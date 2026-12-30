import { sameSequenceLayout } from './use-sequence';
import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ToggleField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { Blend, Play } from 'lucide-react';
import {
  clipEnd,
  clipFadeWindows,
  endsAt,
  spanDuration,
} from '../../features/video/review/montage/clock';
import type { SequenceClip, SequenceTrack } from '../../features/video/review/montage/model';
import type { ReviewTransitionSettings } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton, reviewTextButtonClassName, reviewTimeLabel } from './controls';
import { ReviewInspectorColumns } from './inspector-sections';
import type { Controls } from './use-sequence-controls';

export function trackSeams(track: SequenceTrack) {
  const materials = track.clips.filter((clip) => clip.cut?.mode !== 'ripple');
  const joins = new Map(track.joins.map((join) => [join.leftId, join]));
  return materials.flatMap((right, index) => {
    const left = materials[index - 1];
    if (!left || left.cut || right.cut || !endsAt(left, right.start)) return [];
    const join = joins.get(left.id);
    return [{ left, right, settings: join?.rightId === right.id ? join.settings : null }];
  });
}
type Seam = ReturnType<typeof trackSeams>[number];
type Props = { track: SequenceTrack; controls: Controls };

function labelForJoin(time: number) {
  return translate('gallery.videoReview.sequenceJoin').replace('{time}', reviewTimeLabel(time));
}

/** Reserve the centre of both trim handles. The join is reached at the top of the seam. */
export function SequenceJoinMarkers({ controls, track }: Props) {
  const select = useRef(controls.select);
  useLayoutEffect(() => {
    select.current = controls.select;
  }, [controls.select]);
  const { blocked, duration } = controls;
  const leftId = controls.focus.leftId;
  const rightId = leftId ? controls.clip?.id : undefined;
  const seams = useMemo(() => trackSeams(track), [track]);
  const selected = leftId
    ? seams.find(({ left, right }) => leftId === left.id && rightId === right.id)
    : undefined;
  return useMemo(
    () => (
      <>
        {selected?.settings && duration > 0 && (
          <span
            className="review-join-window"
            aria-hidden
            style={{
              left: ((selected.right.start - selected.settings.before) * 100) / duration + '%',
              width: ((selected.settings.before + selected.settings.after) * 100) / duration + '%',
            }}
          />
        )}
        {seams.map(({ left, right, settings }) => {
          const active = leftId === left.id && rightId === right.id;
          return (
            <button
              key={right.id}
              type="button"
              aria-label={labelForJoin(right.start)}
              title={labelForJoin(right.start)}
              data-ui="gallery.videoReview.sequenceJoin"
              disabled={blocked}
              aria-pressed={active}
              style={{ left: (100 * right.start) / duration + '%' }}
              className={[
                'absolute top-0 z-10 flex size-4 -translate-x-1/2 items-center ' +
                  'justify-center rounded border bg-[var(--sniptale-color-surface-panel)]',
                active
                  ? 'border-current'
                  : settings
                    ? 'border-transparent'
                    : 'border-transparent opacity-0 hover:opacity-100 focus-visible:opacity-100',
              ].join(' ')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                select.current(
                  { trackId: track.id, clipId: right.id, leftId: left.id },
                  right.start
                );
              }}
            >
              <Blend aria-hidden size={12} />
            </button>
          );
        })}
      </>
    ),
    [seams, selected, leftId, rightId, blocked, duration, track.id]
  );
}

export function ClipFadeField({
  controls,
  track,
  clip,
  edge,
  atSeam = false,
}: Props & { clip: SequenceClip; edge: 'start' | 'end'; atSeam?: boolean }) {
  const entering = edge === 'start';
  const label = translate(
    entering
      ? atSeam
        ? 'gallery.videoReview.clipRightFadeIn'
        : 'gallery.videoReview.clipFadeIn'
      : atSeam
        ? 'gallery.videoReview.clipLeftFadeOut'
        : 'gallery.videoReview.clipFadeOut'
  );
  const join = track.joins.find((item) => (entering ? item.rightId : item.leftId) === clip.id);
  if (join) {
    const time = entering ? clip.start : clipEnd(clip);
    const caption = `${label} · ${labelForJoin(time)}`;
    return (
      <ReviewButton
        label={caption}
        title={translate('gallery.videoReview.clipFadeJoin')}
        className={reviewTextButtonClassName}
        disabled={controls.blocked}
        onClick={() =>
          controls.select({ trackId: track.id, clipId: join.rightId, leftId: join.leftId }, time)
        }
      >
        <Blend size={14} aria-hidden />
        {caption}
      </ReviewButton>
    );
  }
  const field = entering ? 'fadeIn' : 'fadeOut';
  const requested = clip[field] ?? 0;
  const duration = spanDuration(clip);
  const actual = clipFadeWindows(track).get(clip.id)?.[field] ?? 0;
  const disabled = track.locked || controls.blocked;
  const change = (seconds: number) =>
    controls.apply({
      kind: 'clip-fade',
      trackId: track.id,
      clipId: clip.id,
      edge,
      seconds,
    });
  const preview = translate('gallery.videoReview.clipFadePreview');
  return (
    <div className="sniptale-parameter-stack" data-clip-fade={edge} role="group" aria-label={label}>
      <ToggleField
        presentation="segments"
        allowSwitchFallback={false}
        label={label}
        disabled={disabled}
        value={requested > 0}
        onChange={(enabled) => change(enabled ? Math.min(0.4, duration / 2) : 0)}
      />
      {requested > 0 && (
        <>
          <DraftNumericRow
            label={translate('gallery.videoReview.zoomTransitionDuration')}
            unit="s"
            min={0}
            max={Math.max(requested, duration)}
            step={0.05}
            precision={3}
            value={requested}
            disabled={disabled}
            onChange={change}
          />
          {actual < requested && (
            <span className="text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.clipFadeFit').replace(
                '{time}',
                formatPreciseTime(actual)
              )}
            </span>
          )}
          {!atSeam && controls.previewJoin && (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={preview}
              disabled={controls.blocked || actual <= 0}
              onClick={() =>
                controls.previewJoin?.(
                  entering ? clip.start : Math.max(clip.start, clipEnd(clip) - actual - 0.5),
                  entering ? Math.min(clipEnd(clip), clip.start + actual + 0.5) : clipEnd(clip)
                )
              }
            >
              <Play size={14} aria-hidden />
              {preview}
            </ReviewButton>
          )}
        </>
      )}
    </div>
  );
}

export function SequenceJoinInspector({
  track,
  controls,
  seam,
  Fields,
}: Props & {
  seam: Seam;
  Fields: ComponentType<{
    value: ReviewTransitionSettings | null;
    disabled: boolean;
    onChange: (value: ReviewTransitionSettings | null) => Promise<boolean>;
  }>;
}) {
  const [failed, setFailed] = useState(false);
  const { left, right, settings } = seam;
  const disabled = track.locked || controls.blocked;
  const commit = async (value: ReviewTransitionSettings | null) => {
    const captured = controls.commands.capture();
    if (disabled || !captured || !sameSequenceLayout(captured.document.sequence, controls.sequence))
      return false;
    try {
      await controls.resource.session.commitSequence(
        {
          kind: 'join',
          trackId: track.id,
          leftId: left.id,
          rightId: right.id,
          settings: value,
        },
        { available: () => controls.commands.isCurrent(captured, 'temporal') }
      );
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  const preview = translate('gallery.videoReview.sequencePreviewJoin');
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.sequenceJoinInspector">
      <h3 className="text-xs font-medium">{labelForJoin(right.start)}</h3>
      <Fields key={right.id} disabled={disabled} value={settings} onChange={commit} />
      {!settings && (
        <ReviewInspectorColumns>
          <ClipFadeField controls={controls} track={track} clip={left} edge="end" atSeam />
          <ClipFadeField controls={controls} track={track} clip={right} edge="start" atSeam />
        </ReviewInspectorColumns>
      )}
      {failed || controls.failed ? (
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.sequenceJoinConflict')}
        </p>
      ) : null}
      <ReviewButton
        label={preview}
        className={reviewTextButtonClassName}
        disabled={controls.blocked || !controls.previewJoin}
        onClick={() => {
          controls.previewJoin?.(
            Math.max(left.start, right.start - (settings?.before ?? left.fadeOut ?? 0) - 0.5),
            Math.min(clipEnd(right), right.start + (settings?.after ?? right.fadeIn ?? 0) + 0.5)
          );
        }}
      >
        <Play size={14} aria-hidden />
        {preview}
      </ReviewButton>
    </div>
  );
}
