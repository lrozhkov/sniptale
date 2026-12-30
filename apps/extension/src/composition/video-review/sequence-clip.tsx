import { SpeedRampSlot } from './speed-ramp';
import { trimSourceAtDelta } from '../../features/video/review/montage/clips';
import { timelineMediaName } from './timeline-label';
import {
  useClipFrame,
  type ClipDraft as Draft,
  type ClipDropRow as DropRow,
  type ClipFrame,
  type ClipLanding,
  type ClipOverlay,
} from './sequence-motion';
import { movingGeometry, nearestOffsets, freeBoundaries, landingRows } from './sequence-move';
import { RippleSyncButton, previewSync, syncMessage } from './sequence-sync';
import {
  followerItems,
  type FollowerItem,
} from '../../features/video/review/montage/clip-followers';
import { ClipFades } from './sequence-fades';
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
  useCallback,
  useSyncExternalStore,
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
import { TextField } from '../../ui/compact-inspector-controls/text-field';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ReviewConfirmation } from './review-dialog';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { useReviewTrackListVisible } from './track-workspace';
import {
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
  FoldHorizontal,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { compositionItem, compositionOf } from '../../features/video/review/montage/composition';
import { webcamLayoutFor } from '../../features/video/review/montage/webcam';
import { clipEnd, endsAt, spanDuration } from '../../features/video/review/montage/clock';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import {
  MAGNET_RELEASE_MARGIN_PX,
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
} from './timeline-magnets';
import { planClipGroup } from '../../features/video/review/montage/clip-group';
import {
  type LinkConflict,
  LinkedConflictHint,
  clipPreviewEvents,
  SequenceDragPreview,
  SpeedImpact,
} from './sequence-drag-preview';
import { ConflictHint, ConflictMarks, conflictInfo } from './sequence-conflict';
import { PlacementFootprint } from './sequence-operation';
import {
  planClipPlacement,
  planStretch,
  stretchClip,
  trimClip,
  rollPartner,
  rollTrim,
  type ClipPlacement,
} from '../../features/video/review/montage/clips';
import type { SpeedSpacing } from '../../features/video/review/montage/speed-layout';
import { positionPartners } from '../../features/video/review/montage/placement';
import { trackName } from './sequence-position';
import type { SequenceClip, SequenceTrack } from '../../features/video/review/montage/model';
import { ClipboardContext } from './project-clipboard';
import { reviewPrimaryModifierAriaKey } from './keyboard-context';
import { ClipboardCopy, ClipboardPaste } from 'lucide-react';
import { formatPreciseTime } from '../library-preview/time-format';
import type { Controls } from './use-sequence-controls';
import {
  clipBox,
  clipSelection,
  extendClipSelection,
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
  reviewCompactTrackButtonClassName,
  reviewDeleteButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
} from './controls';

type Target = { controls: Controls; track: SequenceTrack; clip: SequenceClip };
type Edge = 'start' | 'end';
const EDGE_STRETCH_SHORTCUTS = ['Shift+ArrowLeft', 'Shift+ArrowRight'].join(' ');

/** Browser geometry is fractional. Retain snapped endpoints, otherwise use the video PTS unit. */
export function gestureTime(track: SequenceTrack | undefined, time: number, fps?: number) {
  if (fps) {
    // The clips are in timeline order. Only the two neighbouring boundaries
    // can win, even when the project clock differs from the media clock.
    const clips = track?.clips ?? [];
    let lo = 0,
      hi = clips.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (clips[mid]!.start < time) lo = mid + 1;
      else hi = mid;
    }
    let nearest = Infinity;
    for (const clip of [clips[lo - 1], clips[lo]]) {
      if (!clip) continue;
      for (const edge of [clip.start, clipEnd(clip)]) {
        if (Math.abs(time - edge) < Math.abs(time - nearest)) nearest = edge;
      }
    }
    if (Math.abs(nearest - time) <= 0.5 / fps) return nearest;
    return Math.round(time * fps) / fps;
  }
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
    options: {
      to?: string;
      closeGap?: boolean;
      preview?: Draft;
      keyboard?: HTMLElement;
      landing?: ClipLanding;
    } = {}
  ) {
    const { to: toTrackId = track.id, closeGap = false, preview, keyboard } = options;
    const plane = keyboard?.closest('[data-ui="gallery.videoReview.timePlane"]');
    if (blocked || (time === clip.start && track.id === toTrackId)) return;
    if (!preview && !group && !closeGap) {
      const destination = controls.sequence.tracks.find((row) => row.id === toTrackId);
      if (destination) {
        const plan = planClipPlacement(destination, time, spanDuration(clip), 'free', clip.id);
        if (plan.conflict) {
          const info = conflictInfo(controls, plan);
          controls.focus.setMoveNotice({
            message: [
              info.title,
              info.detail,
              info.shift && translate('gallery.videoReview.conflictOther'),
            ]
              .filter(Boolean)
              .join(' · '),
          });
          return;
        }
      }
    }
    controls.apply(
      {
        kind: 'move',
        ...selected,
        toTrackId,
        time,
        ripple: closeGap || !!preview?.insert,
        ...(preview?.solo && { solo: true as const }),
        ...((preview?.groupPlan?.replaced ||
          (preview?.plan?.mode === 'overwrite' && preview.plan.occupied.length)) && {
          overwrite: true as const,
        }),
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
      options.landing
    );
  }
  function copyTo(time: number, toTrackId: string, ripple: boolean, landing?: ClipLanding) {
    if (blocked) return;
    controls.apply(
      { kind: 'duplicate', ...selected, toTrackId, time, ripple },
      () => {
        if (group) selectCopies(controls, group);
        else controls.accepted(toTrackId, time);
        controls.seek(time);
      },
      landing
    );
  }
  function duplicate() {
    copyTo(group?.end ?? end, track.id, true);
  }
  function remove(ripple = false) {
    if (clip.cut) {
      void controls.cuts?.restore(clip);
      return;
    }
    if (!blocked) controls.apply({ kind: 'remove', ...selected, ripple });
  }
  function trim(edge: Edge, sourceTime: number, landing?: ClipLanding, partnerId?: string) {
    if (blocked || sourceTime === trimPoint(clip, edge)) return;
    controls.apply(
      { kind: 'trim', ...target, edge, sourceTime, ...(partnerId && { partnerId }) },
      () => controls.focus.select(track.id, clip.id),
      landing
    );
  }
  const time = gestureTime(track, controls.time, controls.focus.frameRate);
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
  const preview = (action: 'duplicate' | 'remove' | 'ripple') =>
    clipPreviewEvents(controls, track, clip, action);
  const duplicateAction: TrackMenuCommand = {
    label: translate(
      group ? 'gallery.videoReview.duplicateAfterGroup' : 'gallery.videoReview.sequenceDuplicate'
    ),
    icon: Copy,
    disabled: blocked,
    preview: preview('duplicate').onFocus,
    run: duplicate,
  };
  const editing: TrackMenuCommand[] = group
    ? [duplicateAction]
    : [
        {
          label: translate('gallery.videoReview.sequenceSplit'),
          icon: SplitSquareHorizontal,
          disabled: blocked || time <= clip.start || time >= end,
          run: () => controls.apply({ kind: 'split', ...target, time }, at(time)),
        },
        duplicateAction,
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
      ];
  const deletion = [
    {
      label: translate('gallery.videoReview.sequenceGap'),
      icon: Trash2,
      destructive: true,
      disabled: blocked,
      preview: preview('remove').onFocus,
      run: () => remove(false),
    },
    {
      label: translate('gallery.videoReview.sequenceRipple'),
      icon: FoldHorizontal,
      destructive: true,
      disabled: blocked,
      preview: preview('ripple').onFocus,
      run: () => remove(true),
    },
  ];
  const itemGroups: (TrackMenuCommand & { destructive?: boolean })[][] = [
    editing,
    reorder,
    group ? [] : [audioAction],
    deletion,
  ].filter((commands) => commands.length > 0);
  return {
    target,
    pick,
    source,
    move,
    duplicate,
    preview,
    copyTo,
    remove,
    trim,
    items: itemGroups.flat(),
    itemGroups,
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
      {controls.configuring && (
        <ReviewButton
          className={reviewCompactTrackButtonClassName}
          label={translate(
            track.webcam?.enabled
              ? 'gallery.videoReview.releaseWebcam'
              : 'gallery.videoReview.assignWebcam'
          )}
          aria-pressed={!!track.webcam?.enabled}
          disabled={controls.blocked || track.locked}
          onClick={() => {
            const base = controls.sequence.sources.find((s) => s.width && s.height);
            if (!base) return;
            const source =
              controls.sequence.sources.find(
                (s) => s.id === track.clips.find((c) => !c.cut)?.sourceId
              ) ?? base;
            const value = track.webcam
              ? { ...track.webcam, enabled: !track.webcam.enabled }
              : webcamLayoutFor(createQuickEditWebcam(source.assetId, source, base));
            if (!track.webcam) {
              const composition = compositionOf(controls.sequence);
              const scene =
                composition.points.findLast((key) => key.time <= controls.time) ??
                composition.initial;
              const item = compositionItem(composition, scene, track.id);
              const pose = item.position ?? track.position;
              if (pose.layout.kind === 'window') value.position = pose;
              const decoration = item.decoration === undefined ? track.decoration : item.decoration;
              if (decoration) value.decoration = decoration;
            }
            controls.apply({ kind: 'webcam-layout', trackId, value }, () =>
              controls.focus.select(trackId)
            );
          }}
        >
          <Video size={14} aria-hidden />
        </ReviewButton>
      )}
      {controls.configuring && <RippleSyncButton lane={'video:' + track.id} />}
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

export function VideoTrackName({ controls, track }: Pick<Target, 'controls' | 'track'>) {
  const [draft, setDraft] = useState(track.name ?? '');
  const disabled = controls.blocked || track.locked;
  const label = translate('gallery.videoReview.sequenceTrackName');
  const changed = draft.trim() !== (track.name ?? '');
  function save() {
    if (!disabled && changed)
      controls.apply({ kind: 'rename-track', trackId: track.id, name: draft });
  }
  return (
    <TextField
      label={label}
      placeholder={trackName(controls, track.id)}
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
      trailingActions={
        <ReviewButton
          className={reviewCompactTrackButtonClassName}
          label={translate('gallery.videoReview.sequenceRenameTrack')}
          disabled={disabled || !changed}
          onClick={save}
        >
          <Check size={14} aria-hidden />
        </ReviewButton>
      }
    />
  );
}

export function VideoTrackActions({ controls }: Pick<Target, 'controls'>) {
  const visible = useReviewTrackListVisible();
  if (!visible || !controls.failed) return null;
  return (
    <div className="flex shrink-0 flex-col gap-1 py-1">
      <p role="alert" className="review-inspector-notice">
        {translate('gallery.videoReview.sequenceFailed')}
      </p>
    </div>
  );
}

export function RemoveVideoTrack({
  controls,
  track,
  variant = 'compact',
}: Pick<Target, 'controls' | 'track'> & { variant?: 'compact' | 'row' }) {
  const trackId = track.id;
  const [removing, setRemoving] = useState<Controls['sequence'] | null>(null);
  const partners = removing ? positionPartners(removing, track) : [];
  const close = () => setRemoving(null);
  const remove = translate('gallery.videoReview.sequenceDeleteTrack');
  return (
    <>
      <ReviewButton
        data-ui="gallery.videoReview.sequenceRemoveTrack"
        className={
          variant === 'row'
            ? `${reviewDeleteButtonClassName} !w-full justify-start`
            : reviewCompactTrackButtonClassName
        }
        label={remove}
        disabled={controls.blocked || track.locked}
        onClick={() => setRemoving(controls.sequence)}
      >
        <Trash2 size={variant === 'row' ? 15 : 14} aria-hidden />
        {variant === 'row' && <span>{remove}</span>}
      </ReviewButton>
      {removing && (
        <ReviewConfirmation cancel={close} title={remove}>
          <ProductModalBody compact>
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
  clientY?: number;
  painted?: Draft;
  geometry?: ReturnType<typeof movingGeometry>;
  heldOffset?: number;
  gaps?: {
    track: SequenceTrack;
    copy: boolean;
    rows: ReturnType<typeof landingRows>;
    boundaries: number[];
  };

  solo?: boolean;
  roll?: boolean;
  speedLinks?: { item: FollowerItem; at: number }[];
  moveLinks?: FollowerItem[];
  earliestFollower?: number;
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
  joint?: { trackId: string; copy: boolean; time: number };
  mode?: ClipPlacement;
  copy?: boolean;
  box?: { clientX: number; clientY: number };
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
function adjoiningEdge(
  track: SequenceTrack,
  clip: SequenceClip,
  start: number,
  threshold: number,
  copy = false
) {
  const length = spanDuration(clip);
  let nearest: number | undefined;
  let previous: SequenceClip | undefined;
  for (const next of track.clips) {
    if ((!copy && next.id === clip.id) || next.cut?.mode === 'ripple') continue;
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
function fitUnderPointer(track: SequenceTrack, clip: SequenceClip, pointer: number, copy = false) {
  let left = 0;
  for (const other of track.clips) {
    if (!copy && other.id === clip.id) continue;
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

function moveDraft(track: SequenceTrack, draft: Draft, mode: ClipPlacement, copy = false) {
  const { clip } = draft;
  const plan = planClipPlacement(
    track,
    clip.start,
    spanDuration(clip),
    mode,
    copy ? undefined : clip.id
  );
  draft.copy = copy;
  if (plan.conflict && plan.occupied[0]) draft.blocker = plan.occupied[0];
  else delete draft.blocker;
  draft.plan = plan;
  draft.conflict = plan.conflict;
  draft.insideCut = plan.protectedCut;
  draft.insert = plan.shift > 0;
}

function trimPoint(clip: SequenceClip, edge: Edge) {
  if (clip.still) return edge === 'start' ? clip.start : clipEnd(clip);
  return edge === 'start' ? clip.sourceStart : clip.sourceEnd;
}

// Past the parent curve the outer piece is only one part of the occupied interval.
// Include material restored between a previously trimmed edge and the end of the parent.
function stripSpan(clip: SequenceClip, draft: SequenceClip) {
  const before = clip.ramp && !draft.ramp && draft.sourceEnd === clip.ramp.sourceStart;
  const after = clip.ramp && !draft.ramp && draft.sourceStart === clip.ramp.sourceEnd;
  const start = after ? clip.start : draft.start;
  const last = before ? clip : draft;
  return { before, after, start, end: clipEnd(last), last };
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
      const duration = controls.sequence.sources.find(
        (item) => item.id === clip.sourceId
      )!.duration;
      const desired = trimSourceAtDelta(clip, edge, delta);
      const point = Math.max(
        0,
        Math.min(duration, snapped ? desired : Math.round(desired * 1e6) / 1e6)
      );
      changed = trimClip(clip, edge, point);
    }
  } catch {
    return { clip, conflict: true };
  }
  const { start, end, last } = stripSpan(clip, changed);
  const blocker = track.clips.find(
    (item) =>
      item.id !== clip.id &&
      item.start < end &&
      clipEnd(item) > start &&
      !endsAt(last, item.start) &&
      !endsAt(item, start)
  );
  return { clip: changed, conflict: start < 0 || !!blocker, ...(blocker && { blocker }) };
}

function DragShortcuts({
  mode,
  copy,
  speed = false,
}: {
  mode: SpeedSpacing;
  copy: boolean;
  speed?: boolean;
}) {
  const keys = [
    {
      key: '1',
      active: mode === 'free',
      label: translate(
        speed ? 'gallery.videoReview.speedNoShift' : 'gallery.videoReview.dragFreeMode'
      ),
    },
    {
      key: '2',
      active: mode === 'shift',
      label: translate(
        speed ? 'gallery.videoReview.speedAllowShift' : 'gallery.videoReview.dragShiftMode'
      ),
    },
    ...(!copy
      ? [
          {
            key: '3',
            active: mode === 'overwrite',
            label: translate('gallery.videoReview.dragOverwriteMode'),
          },
        ]
      : []),
    { key: 'D', active: copy, label: translate('gallery.videoReview.dragCopyMode') },
  ];
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
      {speed && mode === 'ripple' && <span>{translate('gallery.videoReview.rampRipple')}</span>}
      {(speed ? keys.slice(0, 3) : keys).map(({ key, active, label }) => (
        <span
          key={key}
          className={
            active
              ? 'font-medium text-[var(--sniptale-color-text-primary)]'
              : 'text-[var(--sniptale-color-text-secondary)]'
          }
        >
          <kbd
            className={
              active
                ? [
                    'mr-1 rounded bg-[var(--sniptale-color-text-primary)]',
                    'text-[var(--sniptale-color-surface-panel)] px-1 font-sans',
                  ].join(' ')
                : 'mr-1 rounded bg-[var(--sniptale-color-surface-hover)] px-1 font-sans'
            }
          >
            {key}
          </kbd>
          {label}
        </span>
      ))}
    </span>
  );
}

// Keep the hint above the isolated rows while the clip stays beneath the playhead.
function ClipDragHint({
  anchor,
  plane,
  edge,
  offsetY,
  atEnd,
  children,
}: {
  anchor: RefObject<HTMLDivElement | null>;
  plane: HTMLElement | null;
  edge: number;
  offsetY: number;
  atEnd: boolean;
  children: ReactNode;
}) {
  const hint = useRef<HTMLOutputElement>(null);
  const position = useRef<(() => void) | null>(null);
  const target = useRef({ edge, offsetY, atEnd });
  useLayoutEffect(() => {
    target.current = { edge, offsetY, atEnd };
    position.current?.();
  }, [edge, offsetY, atEnd]);
  useLayoutEffect(() => {
    const node = anchor.current;
    const lane = node?.parentElement;
    const label = hint.current;
    if (!node || !plane || !label || !lane) return;
    const viewport = plane.closest('[data-ui="gallery.videoReview.timelineViewport"]');
    // Read layout only when geometry changes. Each drag tick already has the exact edge.
    const measure = () => {
      const area = plane.getBoundingClientRect();
      const bounds = viewport?.getBoundingClientRect() ?? area;
      const row = lane.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      const baseTop = rect.top - target.current.offsetY;
      label.style.maxWidth = Math.min(360, bounds.width - 12) + 'px';
      const width = label.offsetWidth;
      const height = label.offsetHeight;
      position.current = () => {
        const { edge, offsetY, atEnd } = target.current;
        const left = row.left + row.width * edge - (atEnd ? width : 0);
        const x = Math.max(bounds.left, Math.min(left, bounds.right - width)) - area.left;
        const above = baseTop + offsetY - height - 6;
        const below = baseTop + offsetY + rect.height + 6;
        const top = above < bounds.top && below + height <= bounds.bottom ? below : above;
        label.style.transform = `translate(${x}px, ${Math.max(bounds.top, top) - area.top}px)`;
      };
      position.current();
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    for (const element of [plane, lane, label, viewport]) if (element) observer?.observe(element);
    viewport?.addEventListener('scroll', measure);
    return () => {
      position.current = null;
      observer?.disconnect();
      viewport?.removeEventListener('scroll', measure);
    };
  }, [anchor, plane]);
  const output = (
    <output
      ref={hint}
      className="pointer-events-none absolute z-50 w-max max-w-96
        whitespace-normal rounded-md border shadow-md tabular-nums
        border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)] px-2.5 py-1.5 text-xs"
      style={plane ? { left: 0, top: 0 } : { bottom: '100%', left: atEnd ? '100%' : 0 }}
    >
      {children}
    </output>
  );
  return plane ? createPortal(output, plane) : output;
}

const ClipWave = memo(function ClipWave({
  start,
  duration,
  wave,
  level,
  muted,
}: {
  start: number;
  duration: number;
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
        timelineStart={start}
        duration={duration}
        offset={start}
        volume={wave.levelAt ? 1 : level}
        gainAt={wave.levelAt}
        muted={muted}
      />
    </div>
  );
});

function singleLanding(clip: SequenceClip, partner?: SequenceClip): ClipLanding {
  const frames = new Map<string, ClipFrame>([[clip.id, { clip }]]);
  if (partner) frames.set(partner.id, { clip: partner });
  return { frames };
}
/** The clip owns only a transient drag. The session accepts one complete command on release. */
export function ReviewSequenceClip(
  target: Target & {
    name: ReturnType<typeof useSourceNames>;

    waveform?: SequenceWaveform | undefined;
    fades?: { fadeIn: number; fadeOut: number } | undefined;
    joinedStart?: number | undefined;
    joinedEnd?: number | undefined;
  }
) {
  const { controls, clip } = target;
  const clipboard = useContext(ClipboardContext);
  const menuTime = useRef<number | undefined>(undefined);
  const pointer = useContext(ReviewTimelinePointerCaptureContext);
  const drag = useRef<Drag | null>(null);
  const scheduledFrame = useRef<number | undefined>(undefined);
  const pending = useClipFrame(controls.motion, controls.sequence, clip.id);
  const preview = pending?.active ? (pending.overlay ?? null) : null;
  const motion = controls.motion;
  function stopFrame() {
    if (scheduledFrame.current !== undefined) cancelAnimationFrame(scheduledFrame.current);
    scheduledFrame.current = undefined;
  }
  useLayoutEffect(
    () => () => {
      stopFrame();
      if (drag.current) {
        drag.current = null;
        motion.cancel();
      }
    },
    [motion]
  );
  const [box, setBox] = useState<ReturnType<typeof clipBox>>();
  const skipClick = useRef(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<(() => void) | null>(null);
  const magnet = useReviewTimelineMagnet({ domain: 'result' });
  const actions = useMemo(
    () =>
      clipCommands({ controls, clip, track: target.track }, () => {
        const button = anchor.current?.querySelector('button');
        if (button) controls.openInsert.current?.(button, target.track.id);
      }),
    [controls, clip, target.track]
  );
  const selected = !controls.focus.leftId && (controls.clip?.id === clip.id || !!actions.group);
  const advanced = controls.cuts?.mode !== 'basic';
  const projection = pending?.overlay;
  const groupDrag = pending?.moving ? pending : undefined;
  const copying = preview?.copy ?? pending?.copy;
  const offsetY = preview?.row?.offsetY ?? pending?.offsetY;
  const display = preview?.clip ?? pending?.clip ?? clip;
  const { before, after, start, end, last } = stripSpan(clip, display);
  const resize = useMemo(() => {
    if (!preview || preview.conflict || preview.edge === 'move') return;
    return {
      trackId: target.track.id,
      clip: preview.clip,
      edge: preview.edge,
      ...(preview.partner && { partner: preview.partner }),
    };
  }, [preview, target.track.id]);
  useReviewResizeBoundary(
    drag.current,
    resize ? (resize.edge === 'end' ? end : display.start) : null,
    null,
    null,
    resize
  );
  const shiftedRows = preview?.groupPlan?.rows.filter((row) => row.shift > 0) ?? [];
  const failed =
    preview?.conflict &&
    !preview.syncBlocked &&
    !preview.followerConflict &&
    !preview.row?.track.locked
      ? (preview.groupPlan?.blockedStep ??
        preview.plan ??
        (preview.blocker && !preview.groupPlan
          ? planClipPlacement(target.track, start, end - start, 'free', clip.id)
          : undefined))
      : undefined;
  const hintAtEnd = preview?.edge === 'end';
  const clipMenu = useMemo(
    () =>
      advanced &&
      !controls.editing && (
        <ReviewTrackControlsDropdown
          busy={controls.blocked}
          disabled={controls.blocked || actions.blocked}
          onOpenMenu={selected ? undefined : actions.pick}
          label={translate('gallery.videoReview.sequenceClipActions')}
          contextTrigger={{ anchor, open: menu }}
          menuDataUi="gallery.videoReview.sequenceClipMenu"
          icon={Film}
          items={
            clipboard
              ? [
                  {
                    label: translate('gallery.videoReview.clipboardCopy'),
                    icon: ClipboardCopy,
                    shortcut: reviewPrimaryModifierAriaKey('C'),
                    run: () =>
                      clipboard.copy({
                        ...actions.target,
                        ...(actions.group && { group: actions.group.ids }),
                      }),
                  },
                  ...(clipboard.canPaste
                    ? [
                        {
                          label: translate('gallery.videoReview.clipboardHere'),
                          icon: ClipboardPaste,
                          shortcut: reviewPrimaryModifierAriaKey('V'),
                          run: () =>
                            clipboard.paste(
                              menuTime.current === undefined
                                ? undefined
                                : { time: menuTime.current, trackId: target.track.id }
                            ),
                        },
                      ]
                    : []),
                  ...actions.items,
                ]
              : actions.items
          }
        />
      ),
    [advanced, controls.editing, controls.blocked, actions, selected, clipboard, target.track.id]
  );
  const sourceName = target.name;
  const { source, filename, partners, previous, next } = useMemo(() => {
    const number = target.track.clips.indexOf(clip) + 1;
    const source = controls.sequence.sources.find((source) => source.id === clip.sourceId);
    const fallback = translate('gallery.videoReview.sequenceClip').replace(
      '{number}',
      String(number)
    );
    const originalName = source ? sourceName(source, number - 1, fallback) : fallback;
    const filename = clip.still ? originalName.replace(/\.webm$/i, '') : originalName;

    return {
      source,
      filename,
      previous: target.track.clips[number - 2],
      next: target.track.clips[number],
      partners: {
        start: rollPartner(target.track, clip, 'start'),
        end: rollPartner(target.track, clip, 'end'),
      },
    };
  }, [target.track, sourceName, clip, controls.sequence.sources]);
  // Observe only the join state. A drag on a neighbour should not repaint this
  // clip on each pointer move once the two edges have separated.
  const subscribeEdges = useCallback(
    (listener: () => void) => {
      const left = previous && motion.subscribe(previous.id, listener);
      const right = next && motion.subscribe(next.id, listener);
      return () => {
        left?.();
        right?.();
      };
    },
    [motion, previous, next]
  );
  function readEdges() {
    const neighbour = (item: SequenceClip | undefined) => {
      if (!item || item.cut) return;
      const frame = motion.read(controls.sequence, item.id);
      if (frame?.copy) return offsetY ? undefined : item;
      if ((frame?.offsetY ?? frame?.overlay?.row?.offsetY ?? 0) !== (offsetY ?? 0)) return;
      return frame?.clip ?? item;
    };
    const left = neighbour(previous);
    const right = neighbour(next);
    return (left && endsAt(left, start) ? 1 : 0) | (right && endsAt(last, right.start) ? 2 : 0);
  }
  const joins = useSyncExternalStore(subscribeEdges, readEdges, readEdges);
  const wave = source?.hasAudio && !clip.audio?.detached ? target.waveform : undefined;
  const silent = !!(
    target.track.audio.muted ||
    target.track.audio.volume === 0 ||
    clip.audio?.muted ||
    clip.audio?.volume === 0
  );
  const duration = end - start;
  const formatEdge = duration < 0.1 ? formatPreciseTime : reviewTimeLabel;
  const range = formatEdge(start) + '–' + formatEdge(end);
  const durationLabel =
    duration >= 60
      ? reviewTimeLabel(duration)
      : translate('gallery.videoReview.intervalSeconds').replace('{value}', duration.toFixed(2));
  const primaryRate = Number((before || after ? clip : display).rate.toFixed(4)) + '×';
  const rate = before ? '1× · ' + primaryRate : after ? primaryRate + ' · 1×' : primaryRate;
  const showRate = before || after || display.rate !== 1;
  const label = filename + (showRate ? ' · ' + rate : '') + ' · ' + range;
  useReviewDragEscape(drag, () => {
    skipClick.current = true;
    magnet.highlight(null);
    stopFrame();

    setBox(undefined);
    controls.motion.cancel();
  });
  function rolling(edge: Edge, offset: number): Draft {
    const partner = partners[edge];
    const blocked = { clip, conflict: true, roll: true };
    if (!partner || !offset) return blocked;
    const at = clip.still ? trimPoint(clip, edge) + offset : trimSourceAtDelta(clip, edge, offset);
    try {
      const { changed, other } = rollTrim(target.track, clip, edge, at, partner.id);
      for (const c of [changed, other]) {
        const source = controls.sequence.sources.find((s) => s.id === c.sourceId);
        if (!source || c.sourceEnd > source.duration + 1e-7) return blocked;
      }
      return { clip: changed, partner: other, roll: true, conflict: false };
    } catch (error) {
      if (error instanceof RangeError) return blocked;
      throw error;
    }
  }
  function dragDraft(current: Drag, delta: number, bypass: boolean) {
    const draft = placementDraft(current, delta, bypass);
    if (!draft.conflict && draft.insert && controls.focus.sync.length) {
      const dest = draft.row?.track.id ?? target.track.id;
      const exclude = new Set([target.track.id, dest]);
      for (const row of draft.groupPlan?.rows ?? []) {
        exclude.add(row.source.id);
        exclude.add(row.destination.id);
      }
      const steps =
        draft.groupPlan?.rows
          .find((r) => r.source.id === target.track.id)
          ?.items.map((i) => i.step) ?? (draft.plan ? [draft.plan] : []);
      const sync = previewSync(controls, exclude, steps);
      if (sync?.blocked) {
        draft.syncBlocked = sync.blocked;
        draft.blockedLinks = sync.items
          .filter((item) => item.conflict)
          .map((item) => ({ ...item, trackId: '' }));
        draft.conflict = true;
      }
    }
    if (current.edge === 'move' && current.solo && !current.copy) draft.solo = true;
    return draft;
  }
  function placementDraft(current: Drag, delta: number, bypass: boolean) {
    const { edge } = current;
    if (edge === 'move' && current.earliestFollower === undefined) {
      const snapshot = controls.resource.session.getSnapshot();
      const links = followerItems(
        current.basis,
        snapshot.document.advancedContent,
        new Set(actions.group?.ids ?? [clip.id]),
        snapshot.snapshot?.workspace.advanced.ui.lockedTracks,
        true
      );
      current.moveLinks = links.filter((link) => link.follow);
      current.earliestFollower = links.reduce(
        (first, item) =>
          !item.follow
            ? first
            : item.unavailable === 'locked'
              ? -Infinity
              : Math.min(first, item.start),
        Infinity
      );
    }
    const solo = !!current.solo && !current.copy;
    const members = actions.group?.members ?? [target];
    if (edge === 'move' && current.geometry?.solo !== solo) {
      current.geometry = movingGeometry(
        members,
        current.moveLinks ?? [],
        controls.resource.session.getSnapshot().document.advancedContent,
        solo
      );
      delete current.heldOffset;
      delete current.joint;
    }
    const geometry = current.geometry;
    const minimum = geometry?.minimum ?? -Infinity;
    const limited = delta < minimum;
    if (limited) delta = minimum;
    const beforeStart = (at: number) =>
      !(current.solo && !current.copy) &&
      (current.earliestFollower ?? Infinity) + at - clip.start < -1e-7;
    const start = edge === 'move' && actions.group ? actions.group.start : clip.start;
    const end = edge === 'move' && actions.group ? actions.group.end : clipEnd(clip);
    const destination = current.row?.track ?? target.track;
    const preferred = current.mode ?? controls.focus.placement;
    const mode = current.shift
      ? 'shift'
      : current.copy && preferred === 'overwrite'
        ? 'free'
        : preferred;
    const threshold = (SNAP_THRESHOLD_PX * controls.duration) / current.width;
    let joint =
      edge === 'move' && !limited && !actions.group && !destination.locked
        ? adjoiningEdge(destination, clip, start + delta, threshold, current.copy)
        : undefined;
    const held = current.joint;
    const margin = (MAGNET_RELEASE_MARGIN_PX * controls.duration) / current.width;
    const distance = held ? Math.abs(held.time - start - delta) : Infinity;
    const retain =
      held &&
      !limited &&
      held.trackId === destination.id &&
      held.copy === !!current.copy &&
      distance <= threshold + margin &&
      (joint === undefined || distance <= Math.abs(joint - start - delta) + margin);
    if (retain) joint = held.time;
    delete current.joint;
    if (joint !== undefined && !(current.row && delta === 0 && joint !== start)) {
      const jointEnd = joint + spanDuration(clip);
      const local = magnet.range({
        edge: 'move',
        start: retain ? joint : start + delta,
        end: retain ? jointEnd : end + delta,
        extendFrom: controls.duration,
        threshold,
        bypass,
        candidates: [joint, jointEnd],
        startBounds: { start: joint, end: joint },
        endBounds: { start: jointEnd, end: jointEnd },
      });
      if (local.candidate !== null) {
        const snapped: Draft = {
          clip: { ...clip, start: joint },
          conflict: false,
          ...(current.row ? { row: current.row } : {}),
        };
        moveDraft(destination, snapped, mode, current.copy);
        if (
          !snapped.conflict &&
          joint - clip.start >= minimum &&
          !beforeStart(snapped.clip.start)
        ) {
          magnet.highlight(local.target);
          const boundary = joint;
          current.joint = { trackId: destination.id, copy: !!current.copy, time: boundary };
          snapped.snapTime = local.target
            ? local.time
            : boundary === 0 ||
                destination.clips.some(
                  (item) => (current.copy || item.id !== clip.id) && endsAt(item, boundary)
                )
              ? boundary
              : jointEnd;
          return snapped;
        }
      }
    }
    const rigid = geometry && (actions.group || geometry.ignored.size > 0) && magnet.movingEdges;
    const match =
      rigid || limited
        ? undefined
        : magnet.range({
            edge,
            start: start + delta,
            end: end + delta,
            extendFrom: controls.duration,
            bypass,
            threshold: current.row && delta === 0 ? 0 : threshold,
          });
    const draftAt = (offset: number, snapped = false): Draft => {
      const exact = snapped;
      if (!snapped && !bypass) {
        offset = Math.round(offset * controls.focus.frameRate) / controls.focus.frameRate;
        snapped = true;
      }
      if (offset < minimum || (limited && !exact)) {
        offset = minimum;
        snapped = true;
      }
      if (current.roll && edge !== 'move') return rolling(edge, offset);
      if (!clip.still && current.shift && edge !== 'move') {
        const stretched = planStretch(
          target.track,
          clip,
          edge,
          offset,
          current.mode ?? controls.focus.speedSpacing
        );
        if (!stretched) return { clip, conflict: true, stretch: true };
        if (!current.speedLinks) {
          const snapshot = controls.resource.session.getSnapshot();
          const members = new Map(
            target.track.clips
              .filter((item) => item.followers?.length)
              .map((item) => [item.id, item])
          );
          current.speedLinks = members.size
            ? followerItems(
                current.basis,
                snapshot.document.advancedContent,
                new Set(members.keys()),
                snapshot.snapshot?.workspace.advanced.ui.lockedTracks,
                true
              ).flatMap((item) => {
                const owner = members.get(item.ownerId);
                const link = owner?.followers?.find(
                  (link) => link.itemId === item.itemId && link.kind === item.kind
                );
                return owner && link ? [{ item, at: owner.start + link.at }] : [];
              })
            : [];
        }
        const blockedLinks: LinkConflict[] = [];
        for (const { item, at } of current.speedLinks) {
          const project = stretched.layout.clocks.get(item.ownerId);
          if (!project) continue;
          const movement = project(at) - at;
          if (
            Math.abs(movement) > 1e-7 &&
            (item.unavailable === 'locked' || item.start + movement < -1e-7)
          )
            blockedLinks.push({ ...item, delta: movement });
        }
        if (blockedLinks.length)
          return {
            clip: stretched.clip,
            stretch: true,
            conflict: true,
            blockedLinks,
            followerConflict: blockedLinks.some((item) => item.unavailable === 'locked')
              ? 'locked'
              : 'start',
          };
        return {
          clip: stretched.clip,
          conflict: false,
          stretch: true,
          speedLayout: stretched.layout,
        };
      }
      const row = current.row;
      const draft = proposed(row ? { ...target, track: row.track } : target, edge, offset, snapped);
      if (edge === 'move' && !actions.group && !destination.locked) {
        const pointer = current.pointerTime;
        if (
          draft.conflict &&
          !exact &&
          !limited &&
          mode !== 'overwrite' &&
          !bypass &&
          pointer !== undefined &&
          (row || pointer < clip.start || pointer >= clipEnd(clip))
        ) {
          const fitted = fitUnderPointer(destination, draft.clip, pointer, current.copy);
          if (fitted !== undefined && fitted - clip.start >= minimum)
            draft.clip = { ...clip, start: fitted };
        }
        moveDraft(destination, draft, mode, current.copy);
      }
      if (row) {
        draft.row = row;
        draft.conflict ||= row.track.locked;
      }
      if (actions.group && edge === 'move') {
        const group = actions.group;
        const delta = Math.max(-group.start, draft.clip.start - clip.start);
        draft.clip = { ...clip, start: clip.start + delta };
        draft.copy = !!current.copy;
        const placement = planClipGroup(
          controls.sequence,
          {
            kind: current.copy ? 'duplicate' : 'move',
            trackId: target.track.id,
            clipId: clip.id,
            toTrackId: destination.id,
            time: current.copy ? group.start + delta : draft.clip.start,
            ripple: mode === 'shift',
            ...(mode === 'overwrite' && { overwrite: true as const }),
          },
          group.ids
        );
        draft.groupPlan = placement;
        draft.conflict = !!placement.conflict;
        draft.insideCut = placement.conflict === 'protected';
        draft.insert = placement.rows.some((row) => row.shift > 0);
        if (placement.blocker) draft.blocker = placement.blocker;
        else delete draft.blocker;
      }
      if (edge === 'move' && beforeStart(draft.clip.start)) {
        draft.conflict = true;
        const movement = draft.clip.start - clip.start;
        draft.blockedLinks = (current.moveLinks ?? [])
          .filter((link) => link.unavailable === 'locked' || link.start + movement < -1e-7)
          .map((link) => ({ ...link, delta: movement }));
        draft.followerConflict = current.earliestFollower === -Infinity ? 'locked' : 'start';
      }
      return draft;
    };
    if (rigid && geometry && !limited && !(current.row && delta === 0)) {
      const seen = new Set<number>();
      for (const hit of rigid(
        geometry.edges,
        delta,
        threshold,
        bypass,
        current.copy ? new Set<string>() : geometry.ignored,
        current.heldOffset
      )) {
        if (hit.offset < minimum || seen.has(hit.offset)) continue;
        seen.add(hit.offset);
        const draft = draftAt(hit.offset, true);
        if (draft.conflict || Math.abs(draft.clip.start - clip.start - hit.offset) > 0.5e-6)
          continue;
        current.heldOffset = hit.offset;
        magnet.highlight(hit.target);
        draft.snapTime = hit.time;
        return draft;
      }
    }
    delete current.heldOffset;
    if (match && match.candidate !== null) {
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
        draft.snapTime = match.time;
        return draft;
      }
    }
    magnet.highlight(null);
    const draft = draftAt(delta);
    if (geometry && limited) {
      draft.limited = true;
      if (!draft.conflict) draft.snapTime = 0;
    }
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
    if (
      geometry &&
      draft.conflict &&
      mode === 'free' &&
      !destination.locked &&
      !draft.followerConflict &&
      (draft.plan?.occupied.length || draft.groupPlan?.blockedStep)
    ) {
      const copy = !!current.copy;
      if (!current.gaps || current.gaps.track !== destination || current.gaps.copy !== copy) {
        const rows = landingRows(current.basis, members, target.track, destination);
        current.gaps = { track: destination, copy, rows, boundaries: freeBoundaries(rows, copy) };
      }
      const { rows, boundaries } = current.gaps;
      const wanted = draft.clip.start - clip.start;
      for (const offset of nearestOffsets(boundaries, wanted, minimum)) {
        if (!copy && destination.id === target.track.id && Math.abs(offset) < 1e-7) continue;
        const choice = draftAt(offset, true);
        if (choice.conflict || !rows.length) continue;
        if (solo) choice.solo = true;
        draft.offer = {
          choice,
          rows: rows.map(({ track, clip }) => ({
            trackId: track.id,
            start: clip.start + offset,
            end: clipEnd(clip) + offset,
          })),
        };
        break;
      }
    }
    return draft;
  }
  function unchangedSnap(previous: Draft | undefined, draft: Draft) {
    // A successful snap on this gesture's immutable sequence has one placement per mode.
    return (
      previous &&
      !previous.conflict &&
      !draft.conflict &&
      draft.snapTime !== undefined &&
      previous.snapTime === draft.snapTime &&
      previous.clip.start === draft.clip.start &&
      clipEnd(previous.clip) === clipEnd(draft.clip) &&
      previous.clip.sourceStart === draft.clip.sourceStart &&
      previous.clip.sourceEnd === draft.clip.sourceEnd &&
      previous.clip.rate === draft.clip.rate &&
      previous.partner?.id === draft.partner?.id &&
      previous.roll === draft.roll &&
      previous.stretch === draft.stretch &&
      previous.speedLayout?.spacing === draft.speedLayout?.spacing &&
      previous.row?.track === draft.row?.track &&
      previous.row?.offsetY === draft.row?.offsetY &&
      previous.plan?.mode === draft.plan?.mode &&
      previous.groupPlan?.mode === draft.groupPlan?.mode &&
      previous.insert === draft.insert &&
      previous.copy === draft.copy &&
      previous.solo === draft.solo &&
      previous.limited === draft.limited
    );
  }
  function companionFrames(draft: Draft, edge: Drag['edge']) {
    const frames = new Map<string, ClipFrame>();
    if (draft.partner) frames.set(draft.partner.id, { clip: draft.partner });
    if (edge === 'move' && actions.group) {
      const mounted = controls.focus.placementRows.current;
      const vertical = new Map<string, number>();
      for (const row of draft.groupPlan?.rows ?? []) {
        if (row.source.id === row.destination.id) continue;
        const from = mounted.get(row.source.id),
          to = mounted.get(row.destination.id);
        if (from && to)
          vertical.set(
            row.source.id,
            to.getBoundingClientRect().top - from.getBoundingClientRect().top
          );
      }
      const delta = draft.clip.start - clip.start;
      for (const member of actions.group.members) {
        if (member.clip.id === clip.id) continue;
        frames.set(member.clip.id, {
          clip: { ...member.clip, start: member.clip.start + delta },
          moving: true,
          copy: !!draft.copy,
          conflict: draft.conflict,
          offsetY: vertical.get(member.track.id) ?? 0,
        });
      }
    }
    return frames;
  }
  function overlay(current: Drag, draft: Draft): ClipOverlay {
    return {
      ...draft,
      edge: current.edge,
      plane: current.node.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]'),
    };
  }
  function showDraft(draft: Draft) {
    const current = drag.current;
    if (!current || unchangedSnap(current.painted, draft)) return;
    current.painted = draft;
    const frames = companionFrames(draft, current.edge);
    frames.set(clip.id, { clip: draft.clip, active: true, overlay: overlay(current, draft) });
    motion.paint(current.basis, frames);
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
    stopFrame();
    updateRow(current);
    current.delta = dragDelta(current, current.scroll.clientX);
    showDraft(dragDraft(current, current.delta, !!current.bypass));
  });
  const modifier = useEffectEvent((event: KeyboardEvent) => {
    const current = drag.current;
    if (current?.delta === undefined) return;
    if (event.key === 'Enter' && current.edge === 'move' && preview?.offer) {
      event.preventDefault();
      event.stopPropagation();
      if (
        event.type !== 'keydown' ||
        event.repeat ||
        event.metaKey ||
        controls.blocked ||
        controls.motion.busy() ||
        controls.editing ||
        actions.blocked ||
        controls.sequence !== current.basis
      )
        return;
      const choice = preview.offer.choice;
      stopFrame();
      drag.current = null;
      magnet.highlight(null);
      if (current.node.hasPointerCapture?.(current.pointerId))
        current.node.releasePointerCapture(current.pointerId);
      commitDraft(current, choice);
      return;
    }
    if (event.key === 'Control' && current.edge === 'move') {
      current.solo = event.ctrlKey;
      showDraft(dragDraft(current, current.delta, event.altKey));
      return;
    }
    if (event.key === 'Control' && current.edge !== 'move') {
      current.roll = event.ctrlKey;
      showDraft(dragDraft(current, current.delta, event.altKey));
      return;
    }
    if (event.key !== 'Shift') {
      if (
        current.edge !== 'move' &&
        current.shift &&
        !clip.still &&
        ['Digit1', 'Digit2', 'Digit3'].includes(event.code) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (event.type === 'keydown' && !event.repeat) {
          current.mode =
            event.code === 'Digit3' ? 'overwrite' : event.code === 'Digit2' ? 'shift' : 'free';
          controls.focus.setSpeedSpacing(current.mode);
          showDraft(dragDraft(current, current.delta, event.altKey));
        }
        return;
      }
      if (
        current.edge !== 'move' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.code !== 'KeyD' && (event.shiftKey || !['1', '2', '3'].includes(event.key)))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type !== 'keydown' || event.repeat) return;
      if (event.code === 'KeyD') current.copy = !current.copy;
      else {
        if (current.copy && event.key === '3') return;
        current.mode = event.key === '1' ? 'free' : event.key === '2' ? 'shift' : 'overwrite';
        controls.focus.setPlacement(current.mode);
      }
    } else if (event.repeat) return;
    current.shift = event.shiftKey;
    showDraft(dragDraft(current, current.delta, event.altKey));
  });
  useEffect(() => {
    if (!dragging) return;
    window.addEventListener('keydown', modifier, true);
    window.addEventListener('keyup', modifier, true);
    return () => {
      window.removeEventListener('keydown', modifier, true);
      window.removeEventListener('keyup', modifier, true);
    };
  }, [dragging]);
  function begin(event: PointerEvent<HTMLButtonElement>, edge: Drag['edge']) {
    skipClick.current = false;
    const box = edge === 'move' && (event.ctrlKey || event.metaKey);
    if (
      event.button !== 0 ||
      !advanced ||
      controls.blocked ||
      controls.motion.busy() ||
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
  function applyStretch(
    edge: Drag['edge'],
    stretched: SequenceClip | null,
    spacing: SpeedSpacing = controls.focus.speedSpacing,
    landing?: ClipLanding
  ) {
    if (!stretched || (stretched.rate === clip.rate && !stretched.ramp)) return;
    const trackId = target.track.id;
    controls.apply(
      {
        kind: 'speed',
        trackIds: [trackId],
        range: { start: clip.start, end: clipEnd(clip) },
        rate: stretched.rate,
        ...(stretched.ramp && { ramp: stretched.ramp }),
        spacing,
        ...(edge === 'start' && { anchorEnd: true }),
      },
      () => controls.accepted(trackId, stretched.start),
      landing ?? singleLanding(stretched)
    );
  }
  function updateRow(current: Drag) {
    if (current.edge === 'move' && current.clientY !== undefined)
      current.row = dropRow(target, current.node, current.clientY);
  }
  const paintLatest = useRef<(current: Drag) => void>(() => {});
  useLayoutEffect(() => {
    paintLatest.current = (current: Drag) => {
      if (
        controls.sequence !== current.basis ||
        controls.blocked ||
        actions.blocked ||
        controls.editing
      )
        return cancel();
      updateRow(current);
      if (current.delta !== undefined)
        showDraft(dragDraft(current, current.delta, !!current.bypass));
    };
  });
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
      stopFrame();
      setBox(undefined);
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
    if (current.intent.armed && current.edge === 'move') {
      current.clientY = event.clientY;
      if (!moving || done || !preview) {
        updateRow(current);
        if (current.row) current.intent.active = true;
      }
    }
    if (!moving && !current.row) {
      if (done) motion.cancel();
      return;
    }
    event.stopPropagation();
    skipClick.current = true;
    if (current.scroll) current.scroll.clientX = event.clientX;
    current.bypass = event.altKey;
    const delta = dragDelta(current, event.clientX);
    current.delta = delta;
    current.shift = event.shiftKey;
    current.roll = current.edge !== 'move' && event.ctrlKey;
    current.solo = current.edge === 'move' && event.ctrlKey;
    if (!done) {
      if (!current.painted) return showDraft(dragDraft(current, delta, event.altKey));
      if (scheduledFrame.current === undefined)
        scheduledFrame.current = requestAnimationFrame(() => {
          scheduledFrame.current = undefined;
          if (drag.current === current) paintLatest.current(current);
        });
      return;
    }
    const proposedDrop = dragDraft(current, delta, event.altKey);
    // A final pointer sample must never expand a destructive edit beyond its visible preview.
    const replacing =
      !!proposedDrop.speedLayout?.removed.length ||
      !!proposedDrop.groupPlan?.replaced ||
      (proposedDrop.plan?.mode === 'overwrite' && proposedDrop.plan.occupied.length > 0);
    const painted = current.painted;
    const draft =
      replacing &&
      painted &&
      (painted.speedLayout?.spacing ?? painted.groupPlan?.mode ?? painted.plan?.mode) ===
        'overwrite' &&
      !!painted.stretch === !!proposedDrop.stretch &&
      painted.row?.track.id === proposedDrop.row?.track.id
        ? painted
        : proposedDrop;
    magnet.highlight(null);
    if (proposedDrop.conflict || draft.conflict || (replacing && draft !== painted))
      return motion.cancel();
    commitDraft(current, draft);
  }
  function commitDraft(current: Drag, draft: Draft) {
    try {
      const frames = companionFrames(draft, current.edge);
      frames.set(clip.id, {
        clip: draft.clip,
        offsetY: draft.row?.offsetY ?? 0,
        moving: current.edge === 'move',
        copy: !!draft.copy,
        overlay: overlay(current, draft),
      });
      const landing = { frames };
      if (current.scroll) {
        current.scroll.released = true;
        released.current = { clip: draft.clip, scroll: current.scroll };
      }
      if (draft.copy)
        actions.copyTo(
          draft.groupPlan?.origin ?? draft.clip.start,
          draft.row?.track.id ?? target.track.id,
          !!draft.insert,
          landing
        );
      else if (draft.stretch)
        applyStretch(current.edge, draft.clip, draft.speedLayout?.spacing, landing);
      else if (current.edge === 'move')
        actions.move(draft.clip.start, {
          to: draft.row?.track.id ?? target.track.id,
          preview: draft,
          landing,
        });
      else
        actions.trim(current.edge, trimPoint(draft.clip, current.edge), landing, draft.partner?.id);
    } finally {
      motion.cancel();
    }
  }
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    magnet.highlight(null);
    skipClick.current = true;
    stopFrame();

    setBox(undefined);
    controls.motion.cancel();
  }
  const openMenu = () => {
    if (!advanced || controls.blocked) return;
    menu.current?.();
  };
  return (
    <>
      {copying && (
        <div
          aria-hidden="true"
          className={[
            '@container/clip pointer-events-none absolute inset-y-1 flex items-center gap-1.5 overflow-hidden',
            'rounded border px-3.5 text-[11px] @max-[114px]/clip:gap-1',
            '@max-[64px]/clip:justify-center @max-[64px]/clip:px-0',
            wave ? 'pb-[min(12px,10cqw)]' : '',
            reviewTimelineItemTone(false, clip.rate === 1 ? 'neutral' : 'speed'),
          ].join(' ')}
          style={{
            left: (100 * clip.start) / controls.duration + '%',
            width: (100 * spanDuration(clip)) / controls.duration + '%',
          }}
        >
          <SequencePoster clip={clip} />
          <span data-clip-name className="min-w-0 truncate @max-[64px]/clip:hidden">
            {timelineMediaName(filename)}
          </span>
          {wave && (
            <ClipWave
              start={clip.start}
              duration={spanDuration(clip)}
              wave={wave}
              muted={silent}
              level={target.track.audio.volume}
            />
          )}
        </div>
      )}
      <div
        ref={anchor}
        className={[
          '@container/clip absolute inset-y-1 rounded border',
          reviewTimelineItemTone(selected, clip.rate === 1 ? 'neutral' : 'speed'),
        ].join(' ')}
        data-review-clip-target=""
        data-joined-start={!!(joins & 1) || undefined}
        data-joined-end={!!(joins & 2) || undefined}
        data-review-moving={preview?.edge === 'move' || groupDrag ? '' : undefined}
        data-review-inserting={projection?.insert && !projection.conflict ? 'true' : undefined}
        data-review-drop-conflict={preview?.conflict || groupDrag?.conflict ? 'true' : undefined}
        data-review-dragging={preview || groupDrag ? 'true' : undefined}
        data-review-clip-group={actions.group ? '' : undefined}
        data-review-snap-domain="display"
        data-review-snap-start={clip.start}
        data-review-snap-end={clipEnd(clip)}
        style={{
          transform: offsetY ? 'translateY(' + offsetY + 'px)' : undefined,
          zIndex: offsetY ? 30 : undefined,
          left: (100 * start) / controls.duration + '%',
          width: (100 * duration) / controls.duration + '%',
        }}
        onPointerMove={(event) => change(event, false)}
        onPointerUp={(event) => change(event, true)}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onContextMenu={(event) => {
          if (!advanced) return;
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          menuTime.current = bounds.width
            ? display.start +
              Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) *
                spanDuration(display)
            : undefined;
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
            'absolute inset-0 flex min-w-0 items-center gap-1.5 overflow-hidden ' +
              'rounded-[inherit] text-[11px] disabled:pointer-events-none',
            'px-3.5 @max-[114px]/clip:gap-1 @max-[64px]/clip:justify-center @max-[64px]/clip:px-0',
            wave ? 'pb-[min(12px,10cqw)]' : '',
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
              if (next) actions.move(clip.start, { to: next.id, keyboard: event.currentTarget });
              return;
            }
            if (
              advanced &&
              (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
            ) {
              event.preventDefault();
              event.stopPropagation();
              menuTime.current = undefined;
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
          {copying && <Copy size={13} className="shrink-0" aria-hidden />}
          <SequencePoster clip={clip} />
          {clip.still ? (
            <Image size={13} className="shrink-0 @max-[36px]/clip:hidden" aria-hidden />
          ) : (
            <Film
              size={13}
              className="hidden shrink-0 @min-[36px]/clip:@max-[128px]/clip:block"
              aria-hidden
            />
          )}
          {showRate && (
            <span className="shrink-0 font-medium tabular-nums @max-[64px]/clip:hidden">
              {rate}
            </span>
          )}
          <span data-clip-name className="min-w-0 truncate @max-[64px]/clip:hidden">
            {timelineMediaName(filename)}
          </span>
          <span
            data-clip-duration
            className={[
              'ml-auto shrink-0 whitespace-nowrap tabular-nums',
              'text-[var(--sniptale-color-text-secondary)] @max-[175px]/clip:hidden',
            ].join(' ')}
          >
            {durationLabel}
          </span>
        </button>
        {wave && (
          <ClipWave
            start={preview?.edge === 'move' || groupDrag ? clip.start : start}
            duration={duration}
            wave={wave}
            muted={silent}
            level={target.track.audio.volume}
          />
        )}
        {before || after ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 border-l border-dashed border-current"
            style={{
              left: (100 * ((before ? clipEnd(display) : display.start) - start)) / duration + '%',
            }}
          />
        ) : (
          selected && !actions.group && !display.still && <SpeedRampSlot id={clip.id} />
        )}
        {advanced && !before && !after && (
          <ClipFades
            controls={controls}
            trackId={target.track.id}
            clip={display}
            fades={pending?.fades ?? target.fades}
            joinedStart={target.joinedStart}
            joinedEnd={target.joinedEnd}
            selected={selected}
            editable={
              !controls.editing &&
              !actions.group &&
              !actions.blocked &&
              (!pending || !!pending.fades)
            }
          />
        )}
        {clipMenu}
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
              title={
                translate(
                  clip.still
                    ? 'gallery.videoReview.presentationDuration'
                    : 'gallery.videoReview.sequenceStretchHint'
                ) + (partners[edge] ? ' · ' + translate('gallery.videoReview.rollHint') : '')
              }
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
                const delta = (event.key === 'ArrowRight' ? 1 : -1) / controls.focus.frameRate;
                if (event.ctrlKey) {
                  const draft = rolling(edge, delta);
                  if (draft.partner)
                    actions.trim(
                      edge,
                      trimPoint(draft.clip, edge),
                      singleLanding(draft.clip, draft.partner),
                      draft.partner.id
                    );
                  else
                    controls.focus.setMoveNotice({
                      message: translate('gallery.videoReview.rollLimit'),
                    });
                  return;
                }
                if (event.shiftKey && !clip.still) {
                  applyStretch(
                    edge,
                    stretchClip(target.track, clip, edge, delta, controls.focus.speedSpacing)
                  );
                  return;
                }
                const draft = proposed(target, edge, delta, true);
                if (!draft.conflict)
                  actions.trim(edge, trimPoint(draft.clip, edge), singleLanding(draft.clip));
                else if (draft.blocker) {
                  const proposedSpan = stripSpan(clip, draft.clip);
                  const plan = planClipPlacement(
                    target.track,
                    proposedSpan.start,
                    proposedSpan.end - proposedSpan.start,
                    'free',
                    clip.id
                  );
                  const info = conflictInfo(controls, plan, { name: target.name, trim: true });
                  controls.focus.setMoveNotice({ message: info.title + ' · ' + info.detail });
                } else
                  controls.focus.setMoveNotice({
                    message: translate('gallery.videoReview.conflictSource'),
                  });
              }}
            />
          ))}
        {preview?.offer?.rows.map((row) => {
          const node = controls.focus.placementRows.current.get(row.trackId);
          return (
            node &&
            createPortal(
              <span
                aria-hidden
                data-review-nearest=""
                style={{
                  left: (100 * row.start) / controls.duration + '%',
                  width: (100 * (row.end - row.start)) / controls.duration + '%',
                }}
              />,
              node,
              row.trackId + ':' + row.start
            )
          );
        })}
        {failed && <ConflictMarks plan={failed} controls={controls} />}
        {projection &&
          (projection.edge === 'move' || projection.speedLayout || projection.blockedLinks) &&
          projection.plane && (
            <SequenceDragPreview
              copying={!!projection.copy}
              solo={!!projection.solo}
              conflict={projection.conflict}
              offerDelta={
                projection.offer ? projection.offer.choice.clip.start - clip.start : undefined
              }
              limited={!!projection.limited}
              blockedLinks={projection.blockedLinks}
              controls={controls}
              plane={projection.plane}
              track={target.track}
              clip={clip}
              group={actions.group}
              destination={projection.row?.track ?? target.track}
              delta={display.start - clip.start}
              speed={projection.speedLayout}
              groupPlan={projection.groupPlan}
              plan={projection.plan}
            />
          )}
        {projection?.plan &&
          !projection.conflict &&
          (projection.insert || projection.plan.occupied.length > 0) && (
            <PlacementFootprint moving controls={controls} plan={projection.plan} />
          )}
        {preview?.snapTime !== undefined && preview.edge === 'move' && (
          <span
            aria-hidden
            data-clip-snap-guide=""
            style={{
              left: ((preview.snapTime - display.start) / spanDuration(display)) * 100 + '%',
            }}
          />
        )}
        {preview?.insert && !preview.conflict && preview.snapTime === undefined && (
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-y-1 left-0 w-0.5 bg-[var(--sniptale-color-accent-emphasis)]"
          />
        )}
        {preview && (
          <ClipDragHint
            anchor={anchor}
            plane={preview.plane}
            edge={(hintAtEnd ? end : display.start) / controls.duration}
            offsetY={offsetY ?? 0}
            atEnd={hintAtEnd}
          >
            {preview.offer && (
              <span className="mb-1 flex items-center justify-between gap-3 font-medium">
                <span>
                  {translate('gallery.videoReview.nearestSpace')} ·{' '}
                  {formatPreciseTime(Math.min(...preview.offer.rows.map((r) => r.start)))}
                </span>
                <kbd>{translate('gallery.videoReview.keyEnter')}</kbd>
              </span>
            )}
            {preview.limited && (
              <span className="block font-medium">
                {translate('gallery.videoReview.startLimit')}
              </span>
            )}
            {preview.syncBlocked ? (
              syncMessage(controls, preview.syncBlocked)
            ) : preview.roll ? (
              preview.partner ? (
                translate('gallery.videoReview.rollTitle') +
                ' · ' +
                formatPreciseTime(
                  preview.edge === 'end' ? duration : spanDuration(preview.partner)
                ) +
                ' / ' +
                formatPreciseTime(preview.edge === 'end' ? spanDuration(preview.partner) : duration)
              ) : (
                translate('gallery.videoReview.rollLimit')
              )
            ) : preview.followerConflict ? (
              <LinkedConflictHint
                reason={preview.followerConflict}
                items={preview.blockedLinks ?? []}
              />
            ) : preview.groupPlan?.conflict === 'bounds' ? (
              translate('gallery.videoReview.groupBounds')
            ) : preview.groupPlan?.conflict === 'locked' ? (
              trackName(controls, preview.groupPlan.blockedTrack!) +
              ' · ' +
              translate('gallery.videoReview.trackEditBlocked')
            ) : preview.row?.track.locked ? (
              translate('gallery.videoReview.trackEditBlocked')
            ) : preview.conflict ? (
              preview.stretch ? (
                translate('gallery.videoReview.sequenceStretchConflict')
              ) : failed ? (
                <ConflictHint
                  info={conflictInfo(controls, failed, {
                    copy: !!preview.copy,
                    group:
                      preview.groupPlan && actions.group
                        ? {
                            selection: actions.group,
                            trackId: target.track.id,
                            clipId: clip.id,
                            time: preview.copy ? preview.groupPlan.origin : display.start,
                            toTrackId: preview.row?.track.id ?? target.track.id,
                          }
                        : undefined,
                    trim: preview.edge !== 'move',
                    name: target.name,
                  })}
                  trim={preview.edge !== 'move'}
                />
              ) : (
                translate('gallery.videoReview.conflictSource')
              )
            ) : preview.stretch ? (
              <span className="flex flex-col gap-1 tabular-nums">
                <span>
                  {rate} · {formatPreciseTime(spanDuration(display))}
                </span>
                {preview.speedLayout && (
                  <>
                    <SpeedImpact layout={preview.speedLayout} />
                    <DragShortcuts speed mode={preview.speedLayout.spacing} copy={false} />
                  </>
                )}
              </span>
            ) : preview.edge === 'move' ? (
              <>
                <span className="flex items-center justify-between gap-3">
                  <span className="truncate font-medium">
                    {actions.group
                      ? translate('gallery.videoReview.sequenceGroupCount').replace(
                          '{count}',
                          String(actions.group.members.length)
                        )
                      : trackName(controls, preview.row?.track.id ?? target.track.id)}
                  </span>
                  <span className="shrink-0">
                    {formatPreciseTime(
                      actions.group
                        ? actions.group.start + display.start - clip.start
                        : display.start
                    )}
                    {' – '}
                    {formatPreciseTime(
                      actions.group ? actions.group.end + display.start - clip.start : end
                    )}
                  </span>
                </span>
                {shiftedRows.slice(0, 2).map((row) => (
                  <span
                    key={row.destination.id}
                    className="block truncate text-[var(--sniptale-color-text-secondary)]"
                  >
                    {trackName(controls, row.destination.id)} ·{' '}
                    {translate('gallery.videoReview.dragShiftBy').replace(
                      '{duration}',
                      formatPreciseTime(row.shift)
                    )}
                  </span>
                ))}
                {shiftedRows.length > 2 && (
                  <span className="block text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.groupMoreRows').replace(
                      '{count}',
                      String(shiftedRows.length - 2)
                    )}
                  </span>
                )}
                {!!preview.groupPlan?.replaced && (
                  <span className="block text-[var(--sniptale-color-danger)]">
                    {translate('gallery.videoReview.dragReplace').replace(
                      '{count}',
                      String(preview.groupPlan.replaced)
                    )}
                  </span>
                )}
                {preview.plan && preview.plan.shift > 0 && (
                  <span className="mt-0.5 block text-[var(--sniptale-color-text-secondary)]">
                    {translate('gallery.videoReview.dragShiftBy').replace(
                      '{duration}',
                      formatPreciseTime(preview.plan.shift)
                    )}
                  </span>
                )}
                {preview.plan?.mode === 'overwrite' && preview.plan.occupied.length > 0 && (
                  <span className="mt-0.5 block font-medium text-[var(--sniptale-color-danger)]">
                    {translate('gallery.videoReview.dragReplace').replace(
                      '{count}',
                      String(preview.plan.occupied.length)
                    )}
                  </span>
                )}
              </>
            ) : (
              label + ' · ' + reviewTimeLabel(duration)
            )}
            {preview.edge === 'move' && !preview.copy && !preview.conflict && (
              <span className="block text-[var(--sniptale-color-text-secondary)]">
                <kbd>{translate('gallery.videoReview.keyCtrl')}</kbd>{' '}
                {translate(
                  preview.solo ? 'gallery.videoReview.soloActive' : 'gallery.videoReview.soloHint'
                )}
              </span>
            )}
            {preview.edge === 'move' &&
              (preview.groupPlan || preview.plan) &&
              !preview.conflict &&
              !preview.row?.track.locked && (
                <DragShortcuts
                  mode={(preview.groupPlan ?? preview.plan)!.mode}
                  copy={!!preview.copy}
                />
              )}
          </ClipDragHint>
        )}
      </div>
    </>
  );
}
