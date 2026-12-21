import { useReviewResizeBoundary } from './timeline-resize-guide';
import { createPortal } from 'react-dom';
import { SequencePoster } from './sequence-posters';
import type { useSourceNames } from './project-sources';
import { ReviewAudioWaveform } from './audio-waveform';
import type { SequenceWaveform } from './sequence-waveform';
import { timelineDragScroll, useTimelineDragScroll } from './timeline-geometry';
import { reviewTimelineHint } from './timeline-hints';
import { ReviewTimelinePointerCaptureContext } from './use-review-selection';
import {
  memo,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ReviewConfirmation } from './review-dialog';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import {
  Plus,
  Check,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Film,
  Image,
  LockKeyhole,
  LockKeyholeOpen,
  SplitSquareHorizontal,
  Trash2,
  Trash,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { clipEnd, endsAt, spanDuration } from '../../features/video/review/montage/clock';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { useReviewTimelineMagnet, useReviewTimelineMagnetModifier } from './timeline-magnets';
import { insideSavedCut, stretchClip, trimClip } from '../../features/video/review/montage/clips';
import { positionPartners } from '../../features/video/review/montage/placement';
import { trackName } from './sequence-position';
import type { SequenceClip, SequenceTrack } from '../../features/video/review/montage/model';
import { formatPreciseTime } from '../library-preview/time-format';
import type { Controls } from './use-sequence-controls';
import {
  clipBox,
  clipSelection,
  extendClipSelection,
  groupMoveConflict,
  GroupBox,
  selectCopies,
} from './sequence-group';
import { ReviewTrackControlsDropdown, type TrackMenuCommand } from './track-controls-menu';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  useReviewDragEscape,
} from './timeline-drag';
import { translate } from '../../platform/i18n';
import {
  ReviewButton,
  reviewTextButtonClassName,
  reviewCompactTrackButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
} from './controls';

type Target = { controls: Controls; track: SequenceTrack; clip: SequenceClip };
type Edge = 'start' | 'end';
const EDGE_STRETCH_SHORTCUTS = ['Shift+ArrowLeft', 'Shift+ArrowRight'].join(' ');

/** Browser geometry is fractional. Retain snapped endpoints, otherwise use the video PTS unit. */
export function gestureTime(track: SequenceTrack | undefined, time: number) {
  const startsAt = track?.clips.find((clip) => Math.abs(clip.start - time) <= 0.5e-6);
  if (startsAt) return startsAt.start;
  const end = track?.clips.find((clip) => Math.abs(clipEnd(clip) - time) <= 0.5e-6);
  return end ? clipEnd(end) : Math.round(time * 1e6) / 1e6;
}

/** All invocation paths use the same local track and occurrence, even if a file appears twice. */
export function clipCommands({ controls, track, clip }: Target, insert?: () => void) {
  const target = { trackId: track.id, clipId: clip.id };
  const group =
    controls.clip && controls.focus.group?.selected.has(clip.id) ? controls.focus.group : undefined;
  const selected = group ? { ...target, group: group.ids } : target;
  const end = clipEnd(clip);
  const pick = () => controls.select(target);
  const index = track.clips.indexOf(clip);
  const source = controls.sequence.sources.find((source) => source.id === clip.sourceId);
  const blocked = controls.blocked || track.locked || !!clip.cut || !!group?.locked;
  const previous = track.clips[index - 1];
  const next = track.clips[index + 1];
  const at =
    (time: number, row = track.id) =>
    () =>
      controls.accepted(row, time);
  function move(
    time: number,
    options: { to?: string; closeGap?: boolean; preview?: Draft; keyboard?: HTMLElement } = {}
  ) {
    const { to: toTrackId = track.id, closeGap = false, preview, keyboard } = options;
    const plane = keyboard?.closest('[data-ui="gallery.videoReview.timePlane"]');
    if (blocked || (time === clip.start && track.id === toTrackId)) return;
    controls.apply(
      {
        kind: 'move',
        ...selected,
        toTrackId,
        time,
        ripple: closeGap || !!preview?.insert,
        closeGap,
      },
      group
        ? undefined
        : () => {
            controls.accepted(toTrackId, time);
            if (plane)
              requestAnimationFrame(() => {
                if (!plane.isConnected || document.activeElement !== document.body) return;
                const nodes = plane.querySelectorAll<HTMLButtonElement>('[data-review-video-clip]');
                Array.from(nodes)
                  .find((node) => node.dataset['reviewVideoClip'] === clip.id)
                  ?.focus();
              });
          },
      preview && {
        clip: preview.clip,
        offset: group ? time - clip.start : 0,
        offsetY: preview.row?.offsetY ?? 0,
      }
    );
  }
  function duplicate() {
    if (blocked) return;
    controls.apply(
      {
        kind: 'duplicate',
        ...selected,
        toTrackId: track.id,
        time: group?.end ?? end,
        ripple: true,
      },
      group ? () => selectCopies(controls, group) : at(end)
    );
  }
  function remove(ripple = false) {
    if (clip.cut) {
      void controls.cuts?.restore(clip);
      return;
    }
    if (!blocked) controls.apply({ kind: 'remove', ...selected, ripple });
  }
  function trim(edge: Edge, sourceTime: number, draft?: SequenceClip) {
    if (blocked || sourceTime === trimPoint(clip, edge)) return;
    controls.apply(
      { kind: 'trim', ...target, edge, sourceTime },
      () => controls.focus.select(track.id, clip.id),
      draft && { clip: draft, offset: 0 }
    );
  }
  const time = gestureTime(track, controls.time);
  const muted = !!clip.audio?.muted;
  const sound = source?.hasAudio && !clip.audio?.detached;
  const audioAction: TrackMenuCommand = {
    label: translate(
      muted ? 'gallery.videoReview.sequenceAudioOn' : 'gallery.videoReview.sequenceAudioOff'
    ),
    icon: muted ? Volume2 : VolumeX,
    disabled: blocked || !sound,
    run: () => controls.apply({ kind: 'clip-audio', ...target, patch: { muted: !muted } }),
  };
  const reorder: TrackMenuCommand[] = group
    ? []
    : [
        {
          label: translate('gallery.videoReview.sequenceMoveEarlier'),
          icon: ArrowLeft,
          disabled: blocked || !previous || !!previous.cut,
          run: () => {
            if (previous) move(previous.start, { closeGap: true });
          },
        },
        {
          label: translate('gallery.videoReview.sequenceMoveLater'),
          icon: ArrowRight,
          disabled: blocked || !next || !!next.cut,
          run: () => {
            if (next) move(clipEnd(next) - (end - clip.start), { closeGap: true });
          },
        },
      ];
  const items: TrackMenuCommand[] = group
    ? [
        {
          label: translate('gallery.videoReview.selectionDuplicate'),
          icon: Copy,
          disabled: blocked,
          run: duplicate,
        },
        {
          label: translate('gallery.videoReview.deleteSelected'),
          icon: Trash,
          disabled: blocked,
          run: () => remove(false),
        },
      ]
    : [
        {
          label: translate('gallery.videoReview.sequenceSplit'),
          icon: SplitSquareHorizontal,
          disabled: blocked || time <= clip.start || time >= end,
          run: () => controls.apply({ kind: 'split', ...target, time }, at(time)),
        },
        {
          label: translate('gallery.videoReview.sequenceDuplicate'),
          icon: Copy,
          disabled: blocked,
          run: duplicate,
        },
        ...(insert
          ? [
              {
                label: translate('gallery.videoReview.sequenceInsert'),
                icon: Video,
                disabled: blocked,
                run: insert,
              },
            ]
          : []),
        ...reorder,
        audioAction,
        {
          label: translate('gallery.videoReview.sequenceGap'),
          icon: Trash,
          disabled: blocked,
          run: () => remove(false),
        },
        {
          label: translate('gallery.videoReview.sequenceRipple'),
          icon: Trash2,
          disabled: blocked,
          run: () => remove(true),
        },
      ];
  return {
    target,
    pick,
    source,
    move,
    duplicate,
    remove,
    trim,
    items,
    reorder,
    blocked,
    group,
    audioAction: sound && !group ? audioAction : undefined,
  };
}

/** Per-layer controls are separate from the shared source-lane preferences. */
export function ReviewVideoTrackSettings({ controls, track }: Pick<Target, 'controls' | 'track'>) {
  const trackId = track.id;
  const index = controls.sequence.tracks.findIndex((layer) => layer.id === trackId);
  return (
    <>
      {(controls.sequence.tracks.length > 1 || !track.visible) && !controls.configuring && (
        <ReviewButton
          className={reviewCompactTrackButtonClassName}
          label={translate(
            track.visible
              ? 'gallery.videoReview.sequenceTrackHide'
              : 'gallery.videoReview.sequenceTrackShow'
          )}
          aria-pressed={!track.visible}
          data-ui="gallery.videoReview.sequenceVisibility"
          disabled={controls.blocked || track.locked}
          onClick={() => controls.apply({ kind: 'visibility', trackId, visible: !track.visible })}
        >
          {track.visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
        </ReviewButton>
      )}
      {(controls.configuring || track.locked) && (
        <ReviewButton
          className={reviewCompactTrackButtonClassName}
          label={translate(
            track.locked
              ? 'gallery.videoReview.sequenceTrackUnlock'
              : 'gallery.videoReview.sequenceTrackLock'
          )}
          aria-pressed={track.locked}
          disabled={controls.blocked}
          onClick={() => controls.apply({ kind: 'lock', trackId, locked: !track.locked })}
        >
          {track.locked ? (
            <LockKeyhole size={14} aria-hidden />
          ) : (
            <LockKeyholeOpen size={14} aria-hidden />
          )}
        </ReviewButton>
      )}
      {controls.configuring && (
        <>
          {controls.sequence.tracks.length > 1 && (
            <>
              <ReviewButton
                className={reviewCompactTrackButtonClassName}
                label={translate('gallery.videoReview.sequenceBringForward')}
                disabled={
                  controls.blocked || track.locked || index >= controls.sequence.tracks.length - 1
                }
                onClick={() => controls.apply({ kind: 'order', trackId, index: index + 1 })}
              >
                <ArrowUp size={14} aria-hidden />
              </ReviewButton>
              <ReviewButton
                className={reviewCompactTrackButtonClassName}
                label={translate('gallery.videoReview.sequenceSendBack')}
                disabled={controls.blocked || track.locked || index === 0}
                onClick={() => controls.apply({ kind: 'order', trackId, index: index - 1 })}
              >
                <ArrowDown size={14} aria-hidden />
              </ReviewButton>
            </>
          )}
          <RemoveVideoTrack controls={controls} track={track} />
        </>
      )}
    </>
  );
}

function VideoTrackName({ controls, track }: Pick<Target, 'controls' | 'track'>) {
  const [draft, setDraft] = useState(track.name ?? '');
  const disabled = controls.blocked || track.locked;
  const label = translate('gallery.videoReview.sequenceTrackName');
  const changed = draft.trim() !== (track.name ?? '');
  function save() {
    if (!disabled && changed)
      controls.apply({ kind: 'rename-track', trackId: track.id, name: draft });
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <ProductInput
        aria-label={label}
        placeholder={label}
        disabled={disabled}
        maxLength={256}
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Enter') save();
            else setDraft(track.name ?? '');
          }
        }}
      />
      <ReviewButton
        className={reviewCompactTrackButtonClassName}
        label={translate('gallery.videoReview.sequenceRenameTrack')}
        disabled={disabled || !changed}
        onClick={save}
      >
        <Check size={14} aria-hidden />
      </ReviewButton>
      <RemoveVideoTrack controls={controls} track={track} />
    </div>
  );
}

export function VideoTrackActions({ controls }: Pick<Target, 'controls'>) {
  const { track } = controls;
  const add = translate('gallery.videoReview.sequenceAddTrack');
  return (
    <div className="flex shrink-0 flex-col gap-1 py-1">
      {track && (
        <VideoTrackName
          key={JSON.stringify([track.id, track.name])}
          controls={controls}
          track={track}
        />
      )}
      <ReviewButton
        className={reviewTextButtonClassName}
        label={add}
        data-ui="gallery.videoReview.sequenceAddTrack"
        disabled={controls.blocked}
        onClick={() => {
          const trackId = crypto.randomUUID();
          controls.apply({ kind: 'add-track', trackId }, () => {
            controls.selectTrack();
            controls.focus.select(trackId);
          });
        }}
      >
        <Plus size={14} aria-hidden />
        {add}
      </ReviewButton>
      {controls.failed && <p role="alert">{translate('gallery.videoReview.sequenceFailed')}</p>}
    </div>
  );
}

function RemoveVideoTrack({ controls, track }: Pick<Target, 'controls' | 'track'>) {
  const trackId = track.id;
  const [removing, setRemoving] = useState<Controls['sequence'] | null>(null);
  const partners = removing ? positionPartners(removing, track) : [];
  const close = () => setRemoving(null);
  const remove = translate('gallery.videoReview.sequenceDeleteTrack');
  return (
    <>
      <ReviewButton
        data-ui="gallery.videoReview.sequenceRemoveTrack"
        className={reviewCompactTrackButtonClassName}
        label={remove}
        disabled={controls.blocked || track.locked}
        onClick={() => setRemoving(controls.sequence)}
      >
        <Trash2 size={14} aria-hidden />
      </ReviewButton>
      {removing && (
        <ReviewConfirmation cancel={close} title={remove}>
          <ProductModalBody compact className="space-y-2 text-sm">
            <p>
              {translate('gallery.videoReview.sequenceDeleteTrackConfirm').replace('{name}', () =>
                trackName(controls, trackId)
              )}
            </p>
            {partners.length > 0 && (
              <p>
                {translate('gallery.videoReview.sequenceRemovePartners').replace('{tracks}', () =>
                  partners.map((item) => trackName(controls, item.id)).join(', ')
                )}
              </p>
            )}
            {(controls.failed ||
              removing !== controls.sequence ||
              partners.some((item) => item.locked)) && (
              <p role="alert">{translate('gallery.videoReview.sequencePositionBlocked')}</p>
            )}
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact tone="secondary" autoFocus onClick={close}>
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="danger"
              data-ui="gallery.videoReview.sequenceDeleteTrack"
              disabled={
                controls.blocked ||
                track.locked ||
                removing !== controls.sequence ||
                partners.some((item) => item.locked)
              }
              onClick={() => controls.apply({ kind: 'delete-track', trackId }, close)}
            >
              {translate('common.actions.delete')}
            </ProductActionButton>
          </ProductModalFooter>
        </ReviewConfirmation>
      )}
    </>
  );
}

type Drag = {
  node: HTMLElement;
  pointerId: number;
  intent: ReturnType<typeof createReviewTimelineDragIntent>;
  edge: Edge | 'move';
  width: number;
  laneLeft: number;
  pointerTime?: number;
  basis: Controls['sequence'];
  scroll: ReturnType<typeof timelineDragScroll>;
  bypass?: boolean;
  delta?: number;
  row?: DropRow | undefined;
  shift?: boolean;
  box?: { clientX: number; clientY: number };
};
type DropRow = { track: SequenceTrack; offsetY: number };
type Draft = {
  clip: SequenceClip;
  conflict: boolean;
  blocker?: SequenceClip;
  row?: DropRow;
  insert?: boolean;
  insideCut?: boolean;
  stretch?: boolean;
};

/** Read the video rows, including empty ones, without activating a new track mid-gesture. */
function dropRow(target: Target, node: HTMLElement, y: number): DropRow | undefined {
  const root = node.closest('[data-ui="gallery.videoReview.timePlane"]');
  const origin = node.closest('[data-review-clip-row]');
  if (!root || !origin || target.controls.sequence.tracks.length < 2) return;
  const from = origin.getBoundingClientRect();
  if (y >= from.top && y < from.bottom) return;
  for (const lane of root.querySelectorAll('[data-review-clip-row]')) {
    if (lane === origin) continue;
    const rect = lane.getBoundingClientRect();
    if (y < rect.top || y >= rect.bottom) continue;
    const id = lane.closest<HTMLElement>('[data-review-owner]')?.dataset['reviewOwner'];
    const track = target.controls.sequence.tracks.find((item) => item.id === id);
    if (track) return { track, offsetY: rect.top - from.top };
  }
}

// Prefer a free joint on the destination row over unrelated guides on other rows.
function adjoiningEdge(track: SequenceTrack, clip: SequenceClip, start: number, threshold: number) {
  const length = spanDuration(clip);
  let nearest: number | undefined;
  let previous: SequenceClip | undefined;
  for (const next of track.clips) {
    if (next.id === clip.id || next.cut?.mode === 'ripple') continue;
    const left = previous ? clipEnd(previous) : 0;
    const right = next.start - length;
    if (right >= left || endsAt({ ...clip, start: left }, next.start)) {
      for (const edge of [left, right]) {
        if (edge < 0 || Math.abs(edge - start) > threshold) continue;
        if (nearest === undefined || Math.abs(edge - start) < Math.abs(nearest - start))
          nearest = edge;
      }
    }
    previous = next;
  }
  const last = previous ? clipEnd(previous) : 0;
  if (
    Math.abs(last - start) <= threshold &&
    (nearest === undefined || Math.abs(last - start) < Math.abs(nearest - start))
  )
    return last;
  return nearest;
}

// When the grab point is in a gap, keep the full clip in that gap even if
// one edge extends over its neighbour. Never search past an occupied interval.
function fitUnderPointer(track: SequenceTrack, clip: SequenceClip, pointer: number) {
  let left = 0;
  for (const other of track.clips) {
    if (other.id === clip.id) continue;
    if (other.start > pointer) {
      const right = other.start - spanDuration(clip);
      if (right < left && !endsAt({ ...clip, start: left }, other.start)) return;
      return Math.max(left, Math.min(clip.start, right));
    }
    left = Math.max(left, clipEnd(other));
    if (left > pointer) return;
  }
  return pointer >= left ? Math.max(left, clip.start) : undefined;
}

function moveDraft(track: SequenceTrack, draft: Draft, shift: boolean) {
  if (!draft.conflict) return;
  const time = draft.clip.start;
  draft.insideCut = insideSavedCut(track, time);
  if (!shift || draft.insideCut) return;
  // Shift inserts at a seam. A free leading edge may also consume an existing gap.
  const crossing = track.clips.find(
    (item) =>
      item.id !== draft.clip.id && item.start < time && time < clipEnd(item) && !endsAt(item, time)
  );
  if (crossing) {
    const end = clipEnd(crossing);
    const start = time - crossing.start <= end - time ? crossing.start : end;
    draft.clip = { ...draft.clip, start };
    if (insideSavedCut(track, start)) {
      draft.insideCut = true;
      return;
    }
  }
  draft.insert = track.clips.some(
    (item) =>
      item.id !== draft.clip.id &&
      item.start >= draft.clip.start &&
      item.start < clipEnd(draft.clip) &&
      !endsAt(draft.clip, item.start)
  );
  draft.conflict = false;
}

function trimPoint(clip: SequenceClip, edge: Edge) {
  if (clip.still) return edge === 'start' ? clip.start : clipEnd(clip);
  return edge === 'start' ? clip.sourceStart : clip.sourceEnd;
}

function proposed(target: Target, edge: Drag['edge'], delta: number, snapped = false): Draft {
  const { track, clip, controls } = target;
  let changed: SequenceClip;
  try {
    if (edge === 'move') {
      changed = {
        ...clip,
        start: Math.max(0, snapped ? clip.start + delta : gestureTime(track, clip.start + delta)),
      };
    } else if (clip.still) {
      const point = trimPoint(clip, edge) + delta;
      changed = trimClip(clip, edge, Math.max(0, snapped ? point : Math.round(point * 1e6) / 1e6));
    } else {
      const current = edge === 'start' ? clip.sourceStart : clip.sourceEnd;
      const duration = controls.sequence.sources.find(
        (item) => item.id === clip.sourceId
      )!.duration;
      const desired = current + delta * clip.rate;
      const point = Math.max(
        0,
        Math.min(duration, snapped ? desired : Math.round(desired * 1e6) / 1e6)
      );
      changed = trimClip(clip, edge, point);
    }
  } catch {
    return { clip, conflict: true };
  }
  const blocker = track.clips.find(
    (item) =>
      item.id !== clip.id &&
      item.start < clipEnd(changed) &&
      clipEnd(item) > changed.start &&
      !endsAt(changed, item.start) &&
      !endsAt(item, changed.start)
  );
  return { clip: changed, conflict: changed.start < 0 || !!blocker, ...(blocker && { blocker }) };
}

// The sticky task rail sits above the isolated video rows. Only the hint
// belongs on the time plane so the clip stays beneath the range and playhead.
function ClipDragHint({
  anchor,
  plane,
  atEnd,
  children,
}: {
  anchor: RefObject<HTMLDivElement | null>;
  plane: HTMLElement | null;
  atEnd: boolean;
  children: ReactNode;
}) {
  const hint = useRef<HTMLOutputElement>(null);
  useLayoutEffect(() => {
    const node = anchor.current;
    const label = hint.current;
    if (!node || !plane || !label) return;
    const viewport = plane.closest('[data-ui="gallery.videoReview.timelineViewport"]');
    const position = () => {
      const area = plane.getBoundingClientRect();
      const bounds = viewport?.getBoundingClientRect() ?? area;
      const rect = node.getBoundingClientRect();
      const width = label.offsetWidth;
      const edge = atEnd ? rect.right : rect.left;
      const left = edge + width <= bounds.right ? edge : edge - width;
      label.style.left =
        Math.max(bounds.left, Math.min(left, bounds.right - width)) - area.left + 'px';
      label.style.top = Math.max(bounds.top, rect.top - label.offsetHeight - 3) - area.top + 'px';
    };
    position();
    viewport?.addEventListener('scroll', position);
    return () => viewport?.removeEventListener('scroll', position);
  });
  const output = (
    <output
      ref={hint}
      className="pointer-events-none absolute z-50 whitespace-nowrap rounded border
        border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)] px-2 py-0.5 text-xs"
      style={plane ? undefined : { bottom: '100%', left: atEnd ? '100%' : 0 }}
    >
      {children}
    </output>
  );
  return plane ? createPortal(output, plane) : output;
}

const ClipWave = memo(function ClipWave({
  clip,
  wave,
  level,
  muted,
}: {
  clip: SequenceClip;
  wave: SequenceWaveform;
  level: number;
  muted: boolean;
}) {
  return (
    <div
      data-review-video-waveform=""
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[30%] overflow-hidden"
    >
      <ReviewAudioWaveform
        waveform={wave}
        timelineStart={clip.start}
        duration={clipEnd(clip) - clip.start}
        offset={clip.start}
        volume={wave.levelAt ? 1 : level}
        gainAt={wave.levelAt}
        muted={muted}
      />
    </div>
  );
});

/** The clip owns only a transient drag. The session accepts one complete command on release. */
export function ReviewSequenceClip(
  target: Target & {
    name: ReturnType<typeof useSourceNames>;
    waveform?: SequenceWaveform | undefined;
  }
) {
  const { controls, clip } = target;
  const pointer = useContext(ReviewTimelinePointerCaptureContext);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<
    (Draft & { edge: Drag['edge']; plane: HTMLElement | null }) | null
  >(null);
  const [box, setBox] = useState<ReturnType<typeof clipBox>>();
  const skipClick = useRef(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<(() => void) | null>(null);
  const magnet = useReviewTimelineMagnet({ domain: 'result' });
  const actions = clipCommands(target, () => {
    const button = anchor.current?.querySelector('button');
    if (button) controls.openInsert.current?.(button, target.track.id);
  });
  const selected = !controls.focus.leftId && (controls.clip?.id === clip.id || !!actions.group);
  const advanced = controls.cuts?.mode !== 'basic';
  const pending = controls.landing?.clip.id === clip.id ? controls.landing : undefined;
  const offsetY = preview?.row?.offsetY ?? pending?.offsetY;
  const display =
    preview?.clip ??
    pending?.clip ??
    (actions.group && controls.offset ? { ...clip, start: clip.start + controls.offset } : clip);
  const end = clipEnd(display);
  const resize = useMemo(() => {
    if (!preview || preview.conflict || preview.edge === 'move') return;
    return { trackId: target.track.id, clip: preview.clip, edge: preview.edge };
  }, [preview, target.track.id]);
  useReviewResizeBoundary(
    drag.current,
    resize ? (resize.edge === 'end' ? end : display.start) : null,
    null,
    null,
    resize
  );
  const hintAtEnd = preview?.edge === 'end';
  const number = target.track.clips.indexOf(clip) + 1;
  const source = controls.sequence.sources.find((source) => source.id === clip.sourceId);
  const fallback = translate('gallery.videoReview.sequenceClip').replace(
    '{number}',
    String(number)
  );
  const wave = source?.hasAudio && !clip.audio?.detached ? target.waveform : undefined;
  const silent = !!(
    target.track.audio.muted ||
    target.track.audio.volume === 0 ||
    clip.audio?.muted ||
    clip.audio?.volume === 0
  );
  const originalName = source ? target.name(source, number - 1, fallback) : fallback;
  const filename = clip.still ? originalName.replace(/\.webm$/i, '') : originalName;
  const formatEdge = spanDuration(display) < 0.1 ? formatPreciseTime : reviewTimeLabel;
  const range = formatEdge(display.start) + '–' + formatEdge(end);
  const rate = Number(display.rate.toFixed(4)) + '×';
  const label = filename + (display.rate !== 1 ? ' · ' + rate : '') + ' · ' + range;
  useReviewDragEscape(drag, () => {
    skipClick.current = true;
    magnet.highlight(null);
    setPreview(null);
    setBox(undefined);
    controls.setOffset(0);
  });
  function dragDraft(current: Drag, delta: number, bypass: boolean) {
    const { edge } = current;
    const start = actions.group?.start ?? clip.start;
    const end = actions.group?.end ?? clipEnd(clip);
    const destination = current.row?.track ?? target.track;
    const threshold = (SNAP_THRESHOLD_PX * controls.duration) / current.width;
    const joint =
      edge === 'move' && !actions.group && !destination.locked
        ? adjoiningEdge(destination, clip, start + delta, threshold)
        : undefined;
    if (joint !== undefined && !(current.row && delta === 0 && joint !== start)) {
      const jointEnd = joint + spanDuration(clip);
      const local = magnet.range({
        edge: 'move',
        start: start + delta,
        end: end + delta,
        extendFrom: controls.duration,
        threshold,
        bypass,
        candidates: [joint, jointEnd],
        startBounds: { start: joint, end: joint },
        endBounds: { start: jointEnd, end: jointEnd },
      });
      if (local.candidate !== null) {
        magnet.highlight(local.target);
        return {
          clip: { ...clip, start: joint },
          conflict: false,
          ...(current.row ? { row: current.row } : {}),
        };
      }
    }
    const match = magnet.range({
      edge,
      start: start + delta,
      end: end + delta,
      extendFrom: controls.duration,
      bypass,
      threshold: current.row && delta === 0 ? 0 : threshold,
    });
    const draftAt = (offset: number, snapped = false): Draft => {
      if (!clip.still && current.shift && edge !== 'move') {
        const stretched = stretchClip(target.track, clip, edge, offset);
        return { clip: stretched ?? clip, conflict: !stretched, stretch: true };
      }
      const row = current.row;
      const draft = proposed(row ? { ...target, track: row.track } : target, edge, offset, snapped);
      if (edge === 'move' && !actions.group && !destination.locked) {
        const pointer = current.pointerTime;
        if (
          draft.conflict &&
          !row &&
          !bypass &&
          pointer !== undefined &&
          (pointer < clip.start || pointer >= clipEnd(clip))
        ) {
          const fitted = fitUnderPointer(destination, draft.clip, pointer);
          if (fitted !== undefined) return { clip: { ...clip, start: fitted }, conflict: false };
        }
        moveDraft(destination, draft, !!current.shift);
      }
      if (row) {
        draft.row = row;
        draft.conflict ||= row.track.locked;
      }
      if (actions.group)
        draft.conflict = groupMoveConflict(actions.group, draft.clip.start - clip.start);
      return draft;
    };
    if (match.candidate !== null) {
      const original = match.edge === 'start' ? start : end;
      const draft = draftAt(match.time - original, true);
      const landed =
        edge === 'move'
          ? original + (draft.clip.start - clip.start)
          : edge === 'start'
            ? draft.clip.start
            : clipEnd(draft.clip);
      // Suppress a guide when source bounds or a collision reject the snap.
      if (!draft.conflict && Math.abs(landed - match.time) <= 0.5e-6) {
        magnet.highlight(match.target);
        return draft;
      }
    }
    magnet.highlight(null);
    const draft = draftAt(delta);
    // A pointer pixel can straddle the edge of an exact fit even with guides off.
    if (
      draft.conflict &&
      joint !== undefined &&
      !bypass &&
      !current.shift &&
      Math.abs(joint - (start + delta)) <= controls.duration / current.width
    ) {
      const fitted = draftAt(joint - start, true);
      if (!fitted.conflict) return fitted;
    }
    return draft;
  }
  function showDraft(draft: Draft) {
    if (!drag.current) return;
    setPreview({
      ...draft,
      edge: drag.current.edge,
      plane: drag.current.node.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]'),
    });
    if (actions.group) controls.setOffset(draft.clip.start - clip.start);
  }
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (current?.delta !== undefined) {
      current.bypass = bypass;
      showDraft(dragDraft(current, current.delta, bypass));
    }
  });
  const dragging = preview !== null;
  // Keep the extension while the session paints the released clip on the old time plane.
  const released = useRef<{ clip: SequenceClip; scroll: Drag['scroll'] } | null>(null);
  const pendingScroll =
    pending && released.current?.clip === pending.clip ? released.current.scroll : undefined;
  function dragDelta(current: Drag, clientX: number) {
    const x = clientX + (current.scroll?.offset() ?? 0);
    current.pointerTime = ((x - current.laneLeft) * controls.duration) / current.width;
    const pixels = x - current.intent.anchorX;
    return current.row && Math.abs(pixels) < 4 ? 0 : (pixels * controls.duration) / current.width;
  }
  useTimelineDragScroll(dragging ? drag.current?.scroll : pendingScroll, () => {
    const current = drag.current;
    if (!current?.scroll) return;
    if (
      controls.sequence !== current.basis ||
      controls.blocked ||
      actions.blocked ||
      controls.editing
    )
      return cancel();
    current.delta = dragDelta(current, current.scroll.clientX);
    showDraft(dragDraft(current, current.delta, !!current.bypass));
  });
  const modifier = useEffectEvent((event: KeyboardEvent) => {
    const current = drag.current;
    if (event.key !== 'Shift' || event.repeat || current?.delta === undefined) return;
    current.shift = event.shiftKey;
    showDraft(dragDraft(current, current.delta, event.altKey));
  });
  useEffect(() => {
    if (!dragging) return;
    window.addEventListener('keydown', modifier);
    window.addEventListener('keyup', modifier);
    return () => {
      window.removeEventListener('keydown', modifier);
      window.removeEventListener('keyup', modifier);
    };
  }, [dragging]);
  function begin(event: PointerEvent<HTMLButtonElement>, edge: Drag['edge']) {
    skipClick.current = false;
    const box = edge === 'move' && (event.ctrlKey || event.metaKey);
    if (
      event.button !== 0 ||
      !advanced ||
      controls.blocked ||
      controls.landing ||
      (actions.blocked && !box) ||
      controls.editing
    )
      return;
    const node = event.currentTarget;
    const lane = node.parentElement?.parentElement?.getBoundingClientRect();
    if (!lane?.width) return;
    event.stopPropagation();
    node.setPointerCapture(event.pointerId);
    drag.current = {
      node,
      pointerId: event.pointerId,
      edge,
      width: lane.width,
      laneLeft: lane.left,
      basis: controls.sequence,
      scroll: !box && edge === 'move' ? timelineDragScroll(node, event.clientX) : undefined,
      ...(box ? { box: { clientX: event.clientX, clientY: event.clientY } } : {}),
      intent: createReviewTimelineDragIntent(event.clientX, edge === 'move' ? 'move' : 'resize'),
    };
  }
  function applyStretch(edge: Drag['edge'], stretched: SequenceClip | null) {
    if (!stretched || stretched.rate === clip.rate) return;
    const trackId = target.track.id;
    controls.apply(
      {
        kind: 'speed',
        trackIds: [trackId],
        range: { start: clip.start, end: clipEnd(clip) },
        rate: stretched.rate,
        ...(edge === 'start' && { anchorEnd: true }),
      },
      () => controls.accepted(trackId, stretched.start),
      { clip: stretched, offset: 0 }
    );
  }
  function change(event: PointerEvent<HTMLDivElement>, done: boolean) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (
      controls.sequence !== current.basis ||
      controls.blocked ||
      (actions.blocked && !current.box) ||
      controls.editing
    ) {
      cancel();
      return;
    }
    if (done) {
      drag.current = null;
      setPreview(null);
      setBox(undefined);
      controls.setOffset(0);
    }
    if (current.box) {
      if (
        !box &&
        Math.hypot(current.box.clientX - event.clientX, current.box.clientY - event.clientY) < 6
      )
        return;
      event.stopPropagation();
      skipClick.current = true;
      const frame = clipBox(current.node, current.box, event);
      if (!done) setBox(frame);
      else if (frame) {
        const pick = clipSelection(controls.sequence, frame.ids, clip.id, clip.id);
        if (pick) controls.select(pick);
      }
      return;
    }
    const moving = advanceReviewTimelineDragIntent(current.intent, event.clientX);
    if (current.intent.armed && current.edge === 'move' && !actions.group) {
      current.row = dropRow(target, current.node, event.clientY);
      if (current.row) current.intent.active = true;
    }
    if (!moving && !current.row) return;
    event.stopPropagation();
    skipClick.current = true;
    if (current.scroll) current.scroll.clientX = event.clientX;
    current.bypass = event.altKey;
    const delta = dragDelta(current, event.clientX);
    current.delta = delta;
    current.shift = event.shiftKey;
    const draft = dragDraft(current, delta, event.altKey);
    if (!done) return showDraft(draft);
    magnet.highlight(null);
    if (draft.conflict) return;
    if (current.scroll) {
      current.scroll.released = true;
      released.current = { clip: draft.clip, scroll: current.scroll };
    }
    if (draft.stretch) {
      applyStretch(current.edge, draft.clip);
    } else if (current.edge === 'move')
      actions.move(draft.clip.start, {
        to: draft.row?.track.id ?? target.track.id,
        preview: draft,
      });
    else actions.trim(current.edge, trimPoint(draft.clip, current.edge), draft.clip);
  }
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    magnet.highlight(null);
    skipClick.current = true;
    setPreview(null);
    setBox(undefined);
    controls.setOffset(0);
  }
  const openMenu = () => {
    if (!advanced || controls.blocked) return;
    menu.current?.();
  };
  return (
    <div
      ref={anchor}
      className={[
        '@container/clip absolute inset-y-1 rounded border',
        reviewTimelineItemTone(selected, clip.rate === 1 ? 'neutral' : 'speed'),
      ].join(' ')}
      data-review-clip-target=""
      data-review-inserting={preview?.insert && !preview.conflict ? 'true' : undefined}
      data-review-drop-conflict={preview?.conflict ? 'true' : undefined}
      data-review-dragging={preview ? 'true' : undefined}
      data-review-clip-group={actions.group ? '' : undefined}
      data-review-snap-domain="display"
      data-review-snap-start={clip.start}
      data-review-snap-end={clipEnd(clip)}
      style={{
        transform: offsetY ? 'translateY(' + offsetY + 'px)' : undefined,
        zIndex: offsetY ? 30 : undefined,
        left: (100 * display.start) / controls.duration + '%',
        width: (100 * (end - display.start)) / controls.duration + '%',
      }}
      onPointerMove={(event) => change(event, false)}
      onPointerUp={(event) => change(event, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onContextMenu={(event) => {
        if (!advanced) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu();
      }}
    >
      <button
        type="button"
        data-review-video-clip={clip.id}
        data-review-hint={
          spanDuration(clip) < 0.1
            ? filename + '\n' + range + ' · ' + formatPreciseTime(spanDuration(clip))
            : reviewTimelineHint(
                filename,
                clip.start,
                clipEnd(clip),
                clip.rate === 1 ? undefined : rate
              )
        }
        data-review-draggable={advanced && !actions.blocked ? 'true' : undefined}
        title={label}
        aria-label={label}
        aria-keyshortcuts={
          advanced && !actions.group && !actions.blocked && controls.sequence.tracks.length > 1
            ? 'Alt+ArrowUp Alt+ArrowDown'
            : undefined
        }
        aria-pressed={selected}
        disabled={controls.blocked || controls.editing}
        className={[
          'absolute inset-0 flex min-w-0 items-center gap-1 overflow-hidden ' +
            'rounded text-[11px] disabled:pointer-events-none',
          'px-3 @max-[28px]/clip:px-0',
          wave ? 'pb-[min(10px,8cqw)]' : '',
        ].join(' ')}
        onPointerDown={(event) => begin(event, 'move')}
        onKeyDown={(event) => {
          if (
            advanced &&
            event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !actions.group &&
            !actions.blocked &&
            (event.key === 'ArrowUp' || event.key === 'ArrowDown')
          ) {
            event.preventDefault();
            event.stopPropagation();
            const tracks = controls.sequence.tracks;
            const index = tracks.findIndex((item) => item.id === target.track.id);
            const next = tracks[index + (event.key === 'ArrowUp' ? 1 : -1)];
            if (next && !next.locked)
              actions.move(clip.start, { to: next.id, keyboard: event.currentTarget });
            return;
          }
          if (
            advanced &&
            (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
          ) {
            event.preventDefault();
            event.stopPropagation();
            openMenu();
          }
          if (event.key === 'Escape' && selected) controls.clear();
        }}
        onClick={(event) => {
          if (event.detail && skipClick.current) return;
          if (advanced && (event.ctrlKey || event.metaKey || event.shiftKey)) {
            const pick = extendClipSelection(
              controls,
              clip.id,
              event.shiftKey,
              event.ctrlKey || event.metaKey
            );
            if (pick) controls.select(pick);
            else controls.select({ trackId: target.track.id });
            return;
          }
          const hit = event.detail ? pointer?.consume?.() : undefined;
          if (hit !== undefined && Number.isFinite(hit))
            controls.select(actions.target, Math.max(clip.start, Math.min(hit, clipEnd(clip))));
          else actions.pick();
        }}
      >
        <SequencePoster clip={clip} />
        {clip.still && <Image size={13} className="shrink-0" aria-hidden />}
        {display.rate !== 1 && <span className="shrink-0 font-medium tabular-nums">{rate}</span>}
        <span className="min-w-0 truncate">{filename}</span>
        <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)] @max-[240px]/clip:hidden">
          {range}
        </span>
      </button>
      {wave && (
        <ClipWave clip={clip} wave={wave} muted={silent} level={target.track.audio.volume} />
      )}
      {advanced && !controls.editing && (
        <ReviewTrackControlsDropdown
          busy={controls.blocked}
          disabled={controls.blocked || actions.blocked}
          onOpenMenu={selected ? undefined : actions.pick}
          label={translate('gallery.videoReview.sequenceClipActions')}
          contextTrigger={{ anchor, open: menu }}
          menuDataUi="gallery.videoReview.sequenceClipMenu"
          icon={Film}
          items={actions.items}
        />
      )}
      {box && <GroupBox frame={box} />}
      {advanced &&
        !controls.editing &&
        !actions.group &&
        !actions.blocked &&
        (['start', 'end'] as const).map((edge) => (
          <button
            key={edge}
            type="button"
            className={
              reviewTimelineResizeHandleClassName + (edge === 'start' ? ' left-0' : ' right-0')
            }
            tabIndex={selected ? 0 : -1}
            data-edge={edge}
            aria-keyshortcuts={clip.still ? undefined : EDGE_STRETCH_SHORTCUTS}
            title={translate(
              clip.still
                ? 'gallery.videoReview.presentationDuration'
                : 'gallery.videoReview.sequenceStretchHint'
            )}
            aria-label={translate(
              edge === 'start'
                ? 'gallery.videoReview.sequenceTrimStart'
                : 'gallery.videoReview.sequenceTrimEnd'
            )}
            onPointerDown={(event) => begin(event, edge)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              event.stopPropagation();
              const delta = (event.key === 'ArrowRight' ? 1 : -1) / 100;
              if (event.shiftKey && !clip.still) {
                applyStretch(edge, stretchClip(target.track, clip, edge, delta));
                return;
              }
              const draft = proposed(target, edge, delta);
              if (!draft.conflict) actions.trim(edge, trimPoint(draft.clip, edge));
            }}
          />
        ))}
      {preview?.conflict && preview.blocker && !actions.group && !preview.row?.track.locked && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 min-w-px bg-current opacity-30"
          style={{
            left:
              Math.max(0, (preview.blocker.start - display.start) / spanDuration(display)) * 100 +
              '%',
            right:
              Math.max(0, (clipEnd(display) - clipEnd(preview.blocker)) / spanDuration(display)) *
                100 +
              '%',
          }}
        />
      )}
      {preview?.insert && !preview.conflict && (
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-y-1 left-0 w-0.5 bg-[var(--sniptale-color-accent-emphasis)]"
        />
      )}
      {preview && (
        <ClipDragHint anchor={anchor} plane={preview.plane} atEnd={hintAtEnd}>
          {preview.row?.track.locked
            ? translate('gallery.videoReview.trackEditBlocked')
            : preview.conflict
              ? preview.stretch
                ? translate('gallery.videoReview.sequenceStretchConflict')
                : !preview.insideCut && !actions.group && preview.edge === 'move'
                  ? translate('gallery.videoReview.sequenceDropConflict') +
                    (preview.blocker
                      ? ' · ' +
                        formatPreciseTime(preview.blocker.start) +
                        ' – ' +
                        formatPreciseTime(clipEnd(preview.blocker))
                      : '')
                  : translate('gallery.videoReview.sequenceClipConflict')
              : preview.stretch
                ? rate +
                  ' · ' +
                  reviewTimeLabel(spanDuration(display)) +
                  (spanDuration(display) < 60 ? ' ' + translate('common.units.seconds') : '')
                : preview.insert
                  ? translate('gallery.videoReview.sequenceInsertShift') +
                    ' · ' +
                    trackName(controls, preview.row?.track.id ?? target.track.id) +
                    ' · ' +
                    reviewTimeLabel(display.start)
                  : label + ' · ' + reviewTimeLabel(spanDuration(display))}
        </ClipDragHint>
      )}
    </div>
  );
}
