import { useState, type ComponentType } from 'react';
import { Blend, Play } from 'lucide-react';
import { clipEnd, endsAt } from '../../features/video/review/montage/clock';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import type { ReviewTransitionSettings } from '../../features/video/review/types';
import { sameReviewValue } from '../../features/video/review/history-value';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewTextButtonClassName, reviewTimeLabel } from './controls';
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

function label(time: number) {
  return translate('gallery.videoReview.sequenceJoin').replace('{time}', reviewTimeLabel(time));
}

/** Reserve the centre of both trim handles. The join is reached at the top of the seam. */
export function SequenceJoinMarkers({ controls, track }: Props) {
  return (
    <>
      {trackSeams(track).map(({ left, right, settings }) => {
        const active = controls.focus.leftId === left.id && controls.clip?.id === right.id;
        return (
          <button
            key={right.id}
            type="button"
            aria-label={label(right.start)}
            title={label(right.start)}
            data-ui="gallery.videoReview.sequenceJoin"
            disabled={controls.blocked}
            aria-pressed={active}
            style={{ left: (100 * right.start) / controls.duration + '%' }}
            className={[
              'absolute top-0 z-10 flex size-4 -translate-x-1/2 items-center ' +
                'justify-center rounded border bg-[var(--sniptale-color-surface)]',
              active
                ? 'border-current'
                : settings
                  ? 'border-transparent'
                  : 'border-transparent opacity-0 hover:opacity-100 focus-visible:opacity-100',
            ].join(' ')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              controls.select(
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
    if (disabled || !captured || !sameReviewValue(captured.document.sequence, controls.sequence))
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
      <h3 className="text-xs font-medium">{label(right.start)}</h3>
      <Fields key={right.id} disabled={disabled} value={settings} onChange={commit} />
      {failed ? (
        <span className="text-xs" role="alert">
          {translate('gallery.videoReview.sequenceJoinConflict')}
        </span>
      ) : null}
      <ReviewButton
        label={preview}
        className={reviewTextButtonClassName}
        disabled={controls.blocked || !controls.previewJoin}
        onClick={() => {
          controls.previewJoin?.(
            Math.max(left.start, right.start - (settings?.before ?? 0) - 0.5),
            Math.min(clipEnd(right), right.start + (settings?.after ?? 0) + 0.5)
          );
        }}
      >
        <Play size={14} aria-hidden />
        {preview}
      </ReviewButton>
    </div>
  );
}
