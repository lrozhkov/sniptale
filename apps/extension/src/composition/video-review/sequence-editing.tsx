import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SquareDashed, RotateCcw, Scissors, Snowflake, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { spanSegments } from '../../features/video/review/montage/clock';
import type {
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { formatPreciseTime } from '../library-preview/time-format';
import { translate } from '../../platform/i18n';
import { NumericRow, ToggleField } from '../../ui/compact-inspector-controls';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
} from './controls';
import { ReviewFreezeDuration, ReviewSpeedOptions } from './edit-actions';
import { sequenceCutMarks, sequenceCutRange, sequenceSpeedPieces } from './sequence-ranges';
import type { SequenceEditing } from './use-sequence-editing';

function interval(range: SequenceRange) {
  return formatPreciseTime(range.start) + ' – ' + formatPreciseTime(range.end);
}

/** Only externally addressable edits have a cut ID. Editor deletions leave no object. */
export function ReviewSequenceEditMarkers({
  track,
  editing,
  select,
}: {
  track: SequenceTrack;
  editing: SequenceEditing | undefined;
  select?(clip: SequenceClip, time: number): void;
}) {
  if (!editing || !editing.duration) return null;
  const width = (time: number) => (100 * time) / editing.duration + '%';
  const choose = (clip: SequenceClip, time: number) => {
    if (select) select(clip, time);
    else void editing.select(track, clip, time);
  };
  const base =
    'absolute flex min-w-4 items-center justify-center gap-1 overflow-hidden rounded border text-[11px]';
  const cuts = sequenceCutMarks(track).filter(({ first }) => first.cut?.mode === 'background');
  return (
    <>
      {cuts.map(({ first, duration }) => (
        <button
          type="button"
          key={first.cut!.id}
          title={translate('gallery.videoReview.sequenceRestoreCut')}
          aria-label={translate('gallery.videoReview.sequenceRestoreCut')}
          disabled={editing.pending}
          onClick={() => choose(first, first.start)}
          className={[base, 'inset-y-1 z-10', reviewTimelineItemTone(false)].join(' ')}
          style={{ left: width(first.start), width: width(duration) }}
        >
          <SquareDashed size={12} aria-hidden />
        </button>
      ))}
      {track.clips.flatMap((clip) =>
        !clip.still && !clip.cut && clip.holds.length
          ? spanSegments(clip).map((part) => {
              if (part.kind !== 'freeze') return null;
              const label =
                translate('gallery.videoReview.freezeFrame') +
                ' · ' +
                interval({ start: part.resultStart, end: part.resultEnd });
              return (
                <button
                  type="button"
                  key={clip.id + ':' + part.freezeId}
                  data-review-sequence-hold={part.freezeId}
                  title={label}
                  aria-label={label}
                  disabled={editing.pending}
                  onClick={() => choose(clip, part.resultStart)}
                  className={[
                    base,
                    '@container/hold bottom-1 z-[9] h-4',
                    reviewTimelineItemTone(false),
                  ].join(' ')}
                  style={{
                    left: width(part.resultStart),
                    width: width(part.resultEnd - part.resultStart),
                  }}
                >
                  <Snowflake size={12} className="shrink-0" aria-hidden />
                  <span className="whitespace-nowrap tabular-nums @max-[64px]/hold:hidden">
                    {reviewTimeLabel(part.resultEnd - part.resultStart)}
                    {part.resultEnd - part.resultStart < 60 &&
                      ' ' + translate('common.units.seconds')}
                  </span>
                </button>
              );
            })
          : []
      )}
    </>
  );
}

function CutProperties({
  clip,
  track,
  editing,
}: {
  clip: SequenceClip;
  track: SequenceTrack;
  editing: SequenceEditing;
}) {
  const cut = clip.cut!;
  const range = sequenceCutRange(track, cut.id);
  const duration = editing.duration + (cut.mode === 'ripple' ? range.end - range.start : 0);
  const [preview, setPreview] = useState<SequenceRange | null>(null);
  const next = cut.mode === 'ripple' ? 'background' : 'ripple';
  const label = translate(
    next === 'background'
      ? 'gallery.videoReview.sequenceBackground'
      : 'gallery.videoReview.sequenceRippleCut'
  );
  return (
    <div className="sniptale-parameter-stack">
      {cut.requested &&
        (cut.requested.start !== range.start || cut.requested.end !== range.end) && (
          <span className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.videoReview.sequenceRequested')} · {interval(cut.requested)}
          </span>
        )}
      {(['start', 'end'] as const).map((edge) => (
        <NumericRow
          key={edge}
          appearance="plain"
          className="w-full"
          label={translate(
            edge === 'start' ? 'gallery.videoReview.rangeStart' : 'gallery.videoReview.rangeEnd'
          )}
          unit="s"
          value={(preview ?? range)[edge]}
          min={0}
          max={duration}
          step={0.01}
          precision={3}
          disabled={editing.blocked}
          onPreviewValue={(value) => setPreview({ ...range, [edge]: value })}
          onCommitValue={(value) => {
            setPreview(null);
            if (value !== range[edge])
              void editing.recut(clip, { ...range, [edge]: value }, cut.mode);
          }}
        />
      ))}
      <ReviewButton
        label={label}
        className={reviewTextButtonClassName}
        disabled={editing.blocked}
        onClick={() => void editing.recut(clip, range, next)}
      >
        {next === 'background' ? (
          <SquareDashed size={15} aria-hidden />
        ) : (
          <Scissors size={15} aria-hidden />
        )}
        <span>{label}</span>
      </ReviewButton>
      <ReviewButton
        label={translate('gallery.videoReview.sequenceRestoreCut')}
        className={reviewTextButtonClassName}
        disabled={editing.blocked}
        onClick={() => void editing.restore(clip)}
      >
        <RotateCcw size={15} aria-hidden />
        <span>{translate('gallery.videoReview.sequenceRestoreCut')}</span>
      </ReviewButton>
    </div>
  );
}

/** Clip properties use the same compact speed and hold controls as the existing inspector. */
export function ReviewSequenceClipTiming({
  clip,
  editing,
}: {
  clip: SequenceClip;
  editing: SequenceEditing | undefined;
}) {
  if (!editing?.track) return null;
  const displayed = editing.track.clips.find((item) => item.id === clip.id);
  if (!displayed || (displayed.still && !displayed.cut)) return null;
  if (displayed.cut)
    return (
      <CutProperties
        key={displayed.cut.id}
        clip={displayed}
        track={editing.track}
        editing={editing}
      />
    );
  const source = editing.sequence.sources.find((source) => source.id === clip.sourceId);
  const audible = !!source?.hasAudio && !clip.audio?.detached;
  const holds = spanSegments(displayed).filter((part) => part.kind === 'freeze');
  return (
    <>
      <ReviewSpeedOptions
        layout="inspector"
        rateLabel={translate('gallery.videoReview.speedMode')}
        rate={clip.rate}
        audio={clip.audio?.speedMode ?? 'speed'}
        busy={editing.blocked}
        audioUnavailable={!audible || clip.rate === 1}
        onExactRate={(value) => void editing.changeSpeed(clip, value)}
        onNormal={() => void editing.changeSpeed(clip, 1)}
        onRate={(value) => void editing.changeSpeed(clip, value)}
        onAudio={(value) => void editing.changeSpeed(clip, clip.rate, value)}
      />
      {displayed.holds.map((hold, index) => (
        <div className="sniptale-parameter-stack" key={hold.id}>
          <span className="text-xs">
            {translate('gallery.videoReview.freezeFrame')} ·{' '}
            {reviewTimeLabel(holds[index]!.resultStart)}
          </span>
          <ReviewFreezeDuration
            label={translate('gallery.videoReview.presentationDuration')}
            duration={hold.duration}
            disabled={editing.blocked}
            onChange={(duration) => void editing.updateHold(clip, hold.id, { duration })}
          />
          <ReviewButton
            label={translate('gallery.videoReview.deleteSelected')}
            className={reviewDeleteButtonClassName}
            disabled={editing.blocked}
            onClick={() => void editing.updateHold(clip, hold.id, null)}
          >
            <Trash2 size={15} aria-hidden />
            <span>{translate('gallery.videoReview.deleteSelected')}</span>
          </ReviewButton>
        </div>
      ))}
    </>
  );
}

/** These actions address only the visible interval, even if a clip was selected before the drag. */
export function ReviewSequenceIntervalActions({
  editing,
  range,
}: {
  editing: SequenceEditing;
  range: SequenceRange;
}) {
  const selection = { kind: 'range', start: range.start, end: range.end } as const;
  const cut = translate('gallery.videoReview.sequenceRippleCut');
  const background = translate('gallery.videoReview.sequenceBackground');
  return (
    <>
      <ReviewButton
        label={cut}
        className={reviewIconButtonClassName}
        data-ui="gallery.videoReview.sequenceCut"
        aria-keyshortcuts="C"
        title={cut + ' · ' + translate('gallery.videoReview.sequenceRippleHint')}
        disabled={editing.blocked || !editing.canApply('cut', selection)}
        onClick={() => void editing.apply('cut', selection)}
      >
        <Scissors size={16} aria-hidden />
      </ReviewButton>
      <ReviewButton
        label={background}
        className={reviewIconButtonClassName}
        data-ui="gallery.videoReview.sequenceBackground"
        title={background + ' · ' + translate('gallery.videoReview.sequenceBackgroundHint')}
        disabled={editing.blocked || !editing.canApply('background', selection)}
        onClick={() => void editing.apply('background', selection)}
      >
        <SquareDashed size={16} aria-hidden />
      </ReviewButton>
    </>
  );
}

export function ReviewSequenceIntervalProperties({
  editing,
  range,
}: {
  editing: SequenceEditing;
  range: SequenceRange;
}) {
  const track = editing.track;
  if (!track || !editing.canApply('speed', { kind: 'range', start: range.start, end: range.end }))
    return <div className="px-2 py-2 text-xs tabular-nums">{interval(range)}</div>;
  return (
    <IntervalSpeed
      key={JSON.stringify([track.id, range.start, range.end, editing.mode])}
      editing={editing}
      track={track}
      range={range}
    />
  );
}

/** Preview the result without taking ownership of the transport until Apply. */
function IntervalSpeed({
  editing,
  range,
  track: owner,
}: {
  editing: SequenceEditing;
  range: SequenceRange;
  track: SequenceTrack;
}) {
  const first = sequenceSpeedPieces(owner, range, 1)[0]!.clip;
  const [rate, setRate] = useState<SequenceClip['rate']>(first.rate);
  const [audio, setAudio] = useState<'speed' | 'mute'>(first.audio?.speedMode ?? 'speed');
  const [tracks, setTracks] = useState([owner.id]);
  const [failed, setFailed] = useState(false);
  const rows = editing.sequence.tracks.flatMap((track, index) => {
    if (editing.mode === 'basic' && track.id !== owner.id) return [];
    const pieces = sequenceSpeedPieces(track, range, rate);
    return pieces.length ? [{ track, pieces, index }] : [];
  });
  const targets = rows.filter(({ track }) => !track.locked && tracks.includes(track.id));
  const audible = targets.some(({ pieces }) =>
    pieces.some(
      ({ clip }) =>
        !clip.audio?.detached &&
        editing.sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio
    )
  );
  const changed = targets.some(({ pieces }) =>
    pieces.some(
      ({ clip }) =>
        clip.rate !== rate ||
        (rate !== 1 && audible && (clip.audio?.speedMode ?? 'speed') !== audio)
    )
  );
  return (
    <div
      data-ui="gallery.videoReview.sequenceSpeed"
      className="sniptale-parameter-stack p-2 text-xs"
    >
      <div className="tabular-nums text-[var(--sniptale-color-text-secondary)]">
        {interval(range)}
      </div>
      <ReviewSpeedOptions
        layout="inspector"
        rate={rate}
        audio={audio}
        onAudio={setAudio}
        onNormal={() => setRate(1)}
        onRate={setRate}
        busy={editing.blocked}
        audioUnavailable={!audible || rate === 1}
      />
      {rows.length > 1 && <p>{translate('gallery.videoReview.sequenceSpeedTracks')}</p>}
      {rows.map(({ track, pieces, index }) => {
        const enabled = targets.some((row) => row.track.id === track.id);
        return (
          <div key={track.id} className="space-y-1">
            {rows.length > 1 && (
              <ToggleField
                label={
                  track.name ??
                  translate('gallery.videoReview.sequenceTrack').replace(
                    '{number}',
                    String(index + 1)
                  )
                }
                value={enabled}
                disabled={editing.blocked || track.locked || owner.id === track.id}
                onChange={(yes) =>
                  setTracks(yes ? [...tracks, track.id] : tracks.filter((id) => id !== track.id))
                }
              />
            )}
            {enabled &&
              pieces.map(({ clip, before, after }) => (
                <div
                  key={clip.id}
                  data-review-speed-piece={clip.id}
                  className="flex items-center justify-between gap-2 tabular-nums"
                >
                  <span>
                    {translate('gallery.videoReview.sequenceClip').replace(
                      '{number}',
                      String(track.clips.indexOf(clip) + 1)
                    )}{' '}
                    · {Number(clip.rate.toFixed(4))}×
                  </span>
                  <span>
                    {formatPreciseTime(before)}
                    {before !== after && ' → ' + formatPreciseTime(after)}
                  </span>
                </div>
              ))}
          </div>
        );
      })}
      {failed && <div role="alert">{translate('gallery.videoReview.sequenceFailed')}</div>}
      <ProductActionButton
        compact
        disabled={editing.blocked || !changed}
        data-ui="gallery.videoReview.sequenceSpeedApply"
        onClick={async () =>
          setFailed(
            !(await editing.changeRangeSpeed(
              range,
              targets.map(({ track }) => track.id),
              rate,
              audio
            ))
          )
        }
      >
        {translate('gallery.videoReview.sequenceSpeedApply')}
      </ProductActionButton>
    </div>
  );
}
