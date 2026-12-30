import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { sameReviewValue } from '../../features/video/review/history-value';
import {
  previewMicrophoneSpeed,
  previewRecordingSpeed,
} from '../../features/video/review/montage/recording-group';
import { SpeedRampInspector, speedMotion, storedMotion } from './speed-ramp';
import { MIN_SEQUENCE_RATE } from '../../features/video/review/speed';
import { SequenceControlsContext } from './use-sequence-controls';
import {
  minimumClipRate,
  speedLayout,
  type SpeedSpacing,
} from '../../features/video/review/montage/speed-layout';
import { previewRangeSpeed, rangeSpeedMotion } from '../../features/video/review/montage/clips';
import { clipPreviewEvents, SequenceDragPreview, SpeedImpact } from './sequence-drag-preview';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SquareDashed, RotateCcw, Scissors, Snowflake, Trash2 } from 'lucide-react';
import { useState, useContext, useEffect, type ReactNode } from 'react';
import { clipEnd, spanSegments, spanDuration } from '../../features/video/review/montage/clock';
import type {
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { formatPreciseTime } from '../library-preview/time-format';
import { translate } from '../../platform/i18n';
import { NumericRow, ToggleField, SegmentedRow } from '../../ui/compact-inspector-controls';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  reviewDeleteButtonClassName,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
} from './controls';
import {
  ReviewInspectorActionTray,
  ReviewInspectorColumn,
  ReviewInspectorColumns,
} from './inspector-sections';
import { ReviewFreezeDuration, ReviewSpeedOptions } from './edit-actions';
import { LinkedScope } from './sequence-operation';
import {
  intervalImpact,
  sequenceCutMarks,
  sequenceCutRange,
  sequenceSpeedPieces,
} from './sequence-ranges';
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
      <ReviewInterval timeBasis="result" start={range.start} end={range.end} />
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
          onCancelValue={() => setPreview(null)}
          onCommitValue={(value) => {
            setPreview(null);
            if (value !== range[edge])
              void editing.recut(clip, { ...range, [edge]: value }, cut.mode);
          }}
        />
      ))}
      <ReviewInspectorActionTray>
        <div className="review-inspector-actions">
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
      </ReviewInspectorActionTray>
    </div>
  );
}

function SpeedSpacingField({ editing }: { editing: SequenceEditing }) {
  if (editing.mode !== 'advanced' || !editing.setSpacing) return null;
  const label = translate('gallery.videoReview.speedNeighbours');
  return (
    <SegmentedRow<SpeedSpacing>
      columns={2}
      label={label}
      ariaLabel={label}
      value={editing.spacing}
      options={[
        {
          value: 'free',
          label: translate('gallery.videoReview.speedNoShift'),
          disabled: editing.blocked,
        },
        {
          value: 'shift',
          label: translate('gallery.videoReview.speedAllowShift'),
          disabled: editing.blocked,
        },
        {
          value: 'overwrite',
          label: translate('gallery.videoReview.dragOverwriteMode'),
          disabled: editing.blocked,
        },
        {
          value: 'ripple',
          label: translate('gallery.videoReview.rampRipple'),
          disabled: editing.blocked,
        },
      ]}
      onChange={editing.setSpacing}
    />
  );
}

function InspectorProjection({ track, layout }: ReturnType<typeof previewRangeSpeed>) {
  const controls = useContext(SequenceControlsContext);
  const plane = controls?.focus.placementRows.current
    .get(track.id)
    ?.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]');
  const clip = track.clips.find((item) => layout.clocks.has(item.id));
  if (!controls || !plane || !clip) return null;
  return (
    <SequenceDragPreview
      controls={controls}
      plane={plane}
      track={track}
      destination={track}
      clip={clip}
      group={undefined}
      delta={0}
      groupPlan={undefined}
      plan={undefined}
      conflict={false}
      copying={false}
      speed={layout}
      showClip
    />
  );
}

function SpeedPreview({
  track,
  clip,
  rate,
  spacing,
}: {
  track: SequenceTrack;
  clip: SequenceClip;
  rate: number;
  spacing: SpeedSpacing;
}) {
  let layout;
  try {
    layout = speedLayout(track, new Set([clip.id]), rate, false, spacing);
  } catch (error) {
    return (
      <span role="alert" className="text-xs">
        {translate(
          error instanceof Error && error.message === 'occupied-cut'
            ? 'gallery.videoReview.placeProtected'
            : 'gallery.videoReview.sequenceStretchConflict'
        )}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap justify-between gap-1 text-xs tabular-nums">
      <span>{formatPreciseTime(spanDuration({ ...clip, rate }))}</span>
      <SpeedImpact layout={layout} />
      <InspectorProjection track={track} layout={layout} />
    </div>
  );
}

// The same result range can survive undo while its source, curve or audio changes.
function speedBasis(clip: SequenceClip) {
  return [
    clip.id,
    clip.sourceId,
    clip.occurrenceId,
    clip.start,
    clip.sourceStart,
    clip.sourceEnd,
    clip.rate,
    clip.ramp,
    clip.holds,
    clip.audio?.speedMode,
  ];
}

function croppedProfile(clip: SequenceClip) {
  const slice = clip.ramp;
  if (
    !slice ||
    (!slice.coverage &&
      slice.sourceStart === clip.sourceStart &&
      slice.sourceEnd === clip.sourceEnd)
  )
    return;
  return { motion: SpeedRamp.restore(slice, clip.rate, clip.sourceStart, clip.sourceEnd), slice };
}

function speedConflict(error: unknown) {
  const reason = error instanceof Error ? error.message : '';
  if (reason === 'track-locked') return translate('gallery.videoReview.trackEditBlocked');
  if (reason === 'recording-offset' || reason === 'recording-member')
    return translate('gallery.videoReview.rampRecordingConflict');
  if (reason === 'occupied-cut') return translate('gallery.videoReview.placeProtected');
  if (reason === 'occupied-clip') return translate('gallery.videoReview.speedNoRoom');
  return translate('gallery.videoReview.sequenceStretchConflict');
}

function ClipSpeedProfile({
  clip,
  track,
  editing,
  audible,
}: {
  clip: SequenceClip;
  track: SequenceTrack;
  editing: SequenceEditing;
  audible: boolean;
}) {
  const [preview, setPreview] = useState<SpeedRamp | null>(null);
  const [pending, setPending] = useState<SpeedRamp | null>(null);
  const [failure, setFailure] = useState<string>();
  // Keep the focused field for consecutive wheel/keyboard steps. An external change
  // (including Undo) must invalidate all drafts and any overwrite confirmation.
  const basis = speedBasis(clip);
  const [field, setField] = useState<{
    basis: typeof basis;
    expected?: typeof basis;
    spacing: SpeedSpacing;
    revision: number;
  }>({ basis, spacing: editing.spacing, revision: 0 });
  // The reader can return the same profile with its properties in a different order.
  const changed = !sameReviewValue(basis, field.basis);
  if (changed || editing.spacing !== field.spacing) {
    setField({
      basis,
      spacing: editing.spacing,
      revision:
        changed && !sameReviewValue(field.expected, basis) ? field.revision + 1 : field.revision,
    });
    setPreview(null);
    setPending(null);
    setFailure(undefined);
  }
  const duration = spanDuration(clip);
  const range = { start: clip.start, end: clip.start + duration };
  const motion = pending ?? speedMotion(clip, clip.rate, clip.ramp);
  const plan = (next: SpeedRamp) =>
    previewRangeSpeed(
      track,
      range,
      next.profile.rate,
      editing.mode === 'basic' ? 'ripple' : editing.spacing,
      storedMotion(next)
    );
  let projected: ReturnType<typeof plan> | undefined;
  let conflict: string | undefined;
  try {
    if (preview || pending) projected = plan(preview ?? motion);
  } catch (error) {
    conflict = speedConflict(error);
  }
  const problem = conflict ?? (!projected && failure);
  async function apply(next: SpeedRamp, confirmed = false) {
    try {
      const impact = plan(next);
      if (impact.layout.removed.length && !confirmed) {
        setPending(next);
        return;
      }
      setPending(null);
      const ramp = storedMotion(next);
      const { ramp: _previous, ...base } = clip;
      const expected = speedBasis({ ...base, rate: next.profile.rate, ...(ramp && { ramp }) });
      setField({ ...field, expected });
      const accepted = await editing.changeSpeed(clip, next.profile.rate, undefined, ramp);
      setFailure(accepted ? undefined : translate('gallery.videoReview.sequenceStretchConflict'));
    } catch (error) {
      setFailure(speedConflict(error));
    }
  }
  return (
    <>
      <SpeedRampInspector
        key={field.revision}
        id={clip.id}
        spacingMode={editing.spacing}
        spacing={<SpeedSpacingField editing={editing} />}
        motion={motion}
        start={clip.start}
        extent={duration}
        cropped={croppedProfile(clip)}
        holds={clip.holds}
        holdSeconds={clip.holds.reduce((n, h) => n + h.duration, 0)}
        disabled={editing.blocked}
        audio={clip.audio?.speedMode ?? 'speed'}
        audible={audible}
        audioDisabled={!!pending}
        onAudio={(value) => void editing.changeSpeed(clip, clip.rate, value, clip.ramp)}
        onPreview={setPreview}
        onChange={apply}
      />
      {projected && (
        <>
          <SpeedImpact layout={projected.layout} />
          <InspectorProjection {...projected} />
        </>
      )}
      {problem && <span role="alert">{problem}</span>}
      {pending && (
        <div className="flex flex-wrap justify-end gap-2">
          <ReviewButton
            label={translate('common.actions.cancel')}
            className={reviewTextButtonClassName}
            disabled={editing.blocked}
            onClick={() => setPending(null)}
          />
          <ProductActionButton
            compact
            disabled={editing.blocked || !!conflict}
            onClick={() => void apply(pending, true)}
          >
            {translate('gallery.videoReview.placeOverwrite')}
          </ProductActionButton>
        </div>
      )}
    </>
  );
}

/** Clip properties use the same compact speed and hold controls as the existing inspector. */
export function ReviewSequenceClipTiming({
  clip,
  editing,
  additionalControls,
}: {
  additionalControls?: ReactNode;
  clip: SequenceClip;
  editing: SequenceEditing | undefined;
}) {
  const [draft, setDraft] = useState<{ id: string; rate: number } | null>(null);
  const [pending, setPending] = useState<{ track: SequenceTrack; id: string; rate: number } | null>(
    null
  );
  useEffect(() => {
    setPending(null);
    setDraft(null);
  }, [clip.id, editing?.track, editing?.spacing]);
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
  const minimum =
    editing.mode === 'advanced'
      ? minimumClipRate(editing.track, displayed, 'end', editing.spacing)
      : undefined;
  const track = editing.track;
  const staged =
    editing.mode === 'advanced' &&
    editing.spacing === 'overwrite' &&
    pending?.track === track &&
    pending.id === clip.id
      ? pending
      : null;
  const preview = draft?.id === clip.id ? draft : staged;
  const commitRate = (rate: number) => {
    if (editing.mode === 'advanced' && editing.spacing === 'overwrite' && rate < clip.rate) {
      try {
        const layout = speedLayout(track, new Set([clip.id]), rate, false, editing.spacing);
        if (layout.removed.length) {
          setPending({ track, id: clip.id, rate });
          return;
        }
      } catch {
        setPending(null);
        setDraft({ id: clip.id, rate });
        return;
      }
    }
    setPending(null);
    if (rate !== clip.rate) void editing.changeSpeed(clip, rate);
  };
  const holds = spanSegments(displayed).filter((part) => part.kind === 'freeze');
  return (
    <ReviewInspectorColumns>
      <ReviewInspectorColumn>
        {displayed.sourceEnd > displayed.sourceStart ? (
          <ClipSpeedProfile
            key={displayed.id}
            clip={displayed}
            track={track}
            editing={editing}
            audible={audible}
          />
        ) : (
          <>
            <ReviewSpeedOptions
              minimum={minimum}
              onDraft={(value) => setDraft(value === null ? null : { id: clip.id, rate: value })}
              layout="inspector"
              rate={staged?.rate ?? clip.rate}
              audio={clip.audio?.speedMode ?? 'speed'}
              busy={editing.blocked}
              audioUnavailable={!audible || clip.rate === 1}
              onExactRate={commitRate}
              onNormal={() => commitRate(1)}
              onRate={commitRate}
              onAudio={(value) => void editing.changeSpeed(clip, clip.rate, value)}
            />
            <SpeedSpacingField editing={editing} />
          </>
        )}
        {editing.mode === 'advanced' && preview && (
          <SpeedPreview
            track={editing.track}
            clip={displayed}
            rate={Math.max(minimum ?? 0, preview.rate)}
            spacing={editing.spacing}
          />
        )}
        {staged && !draft && (
          <div className="flex flex-wrap justify-end gap-2">
            <ReviewButton
              label={translate('common.actions.cancel')}
              className={reviewTextButtonClassName}
              disabled={editing.blocked}
              onClick={() => setPending(null)}
            />
            <ProductActionButton
              compact
              disabled={editing.blocked}
              onClick={async () => {
                if (await editing.changeSpeed(clip, staged.rate)) setPending(null);
              }}
            >
              {translate('gallery.videoReview.placeOverwrite')}
            </ProductActionButton>
          </div>
        )}
        {minimum !== undefined &&
          minimum > MIN_SEQUENCE_RATE &&
          displayed.ramp?.mode !== 'speed' &&
          !preview &&
          editing.spacing !== 'overwrite' && (
            <span className="text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.speedLimit').replace(
                '{rate}',
                String(Math.ceil(minimum * 10000) / 10000)
              )}
            </span>
          )}
        {holds.length > 0 && (
          <ReviewDetails
            label={translate('gallery.videoReview.freezeFrames')}
            preferenceId="sequence-clip:holds"
            summary={String(holds.length)}
          >
            <ol className="space-y-1">
              {displayed.holds.map((hold, index) => {
                const time = formatPreciseTime(holds[index]!.resultStart);
                return (
                  <li
                    key={hold.id}
                    className="grid min-w-0 grid-cols-[minmax(max-content,1fr)_minmax(0,9rem)_auto] items-center gap-1"
                  >
                    <span className="text-xs tabular-nums">{time}</span>
                    <ReviewFreezeDuration
                      inline
                      label={translate('gallery.videoReview.presentationDuration') + ' · ' + time}
                      duration={hold.duration}
                      disabled={editing.blocked}
                      onChange={(duration) => void editing.updateHold(clip, hold.id, { duration })}
                    />
                    <ReviewButton
                      label={translate('gallery.videoReview.deleteSelected') + ' · ' + time}
                      className={reviewDeleteButtonClassName}
                      disabled={editing.blocked}
                      onClick={() => void editing.updateHold(clip, hold.id, null)}
                    >
                      <Trash2 size={15} aria-hidden />
                    </ReviewButton>
                  </li>
                );
              })}
            </ol>
          </ReviewDetails>
        )}
      </ReviewInspectorColumn>
      {additionalControls && <ReviewInspectorColumn>{additionalControls}</ReviewInspectorColumn>}
    </ReviewInspectorColumns>
  );
}

function intervalScope(editing: SequenceEditing, range: SequenceRange) {
  const { track } = editing;
  if (!track) return;
  const impact = intervalImpact(track, range);
  if (!impact.spans.length) return;
  const name =
    track.name ??
    translate('gallery.videoReview.sequenceTrack').replace(
      '{number}',
      String(editing.sequence.tracks.findIndex((row) => row.id === track.id) + 1)
    );
  const duration = (time: number) => formatPreciseTime(time);
  const ripple = translate('gallery.videoReview.cutImpact')
    .replace('{duration}', duration(impact.removed))
    .replace('{count}', String(impact.later.length));
  const clear = translate('gallery.videoReview.clearImpact').replace(
    '{duration}',
    duration(impact.cleared)
  );
  const gap = impact.removed - impact.cleared;
  return { name, impact, ripple, clear, gap };
}

/** These actions address only the visible interval, even if a clip was selected before the drag. */
export function ReviewSequenceIntervalActions({
  editing,
  range,
  showLabels = false,
}: {
  editing: SequenceEditing;
  range: SequenceRange;
  showLabels?: boolean;
}) {
  const selection = { kind: 'range', start: range.start, end: range.end } as const;
  const scope = intervalScope(editing, range);
  const controls = useContext(SequenceControlsContext);
  const events = (action: 'ripple' | 'remove') => {
    const track = editing.track;
    const clip = track?.clips.find((c) => !c.cut);
    return controls && scope && track && clip && editing.mode !== 'basic'
      ? clipPreviewEvents(
          controls,
          track,
          clip,
          action,
          action === 'ripple' ? scope.impact.spans : scope.impact.footage
        )
      : {};
  };
  const cut = translate('gallery.videoReview.sequenceRippleCut');
  const background = translate('gallery.videoReview.sequenceBackground');
  const buttonClass = showLabels ? reviewTextButtonClassName : reviewIconButtonClassName;
  return (
    <>
      <ReviewButton
        label={cut}
        className={buttonClass + ' review-inspector-danger'}
        data-ui={showLabels ? undefined : 'gallery.videoReview.sequenceCut'}
        {...events('ripple')}
        aria-keyshortcuts="C"
        title={
          cut +
          ' · ' +
          (scope
            ? scope.name + ' · ' + scope.ripple
            : translate('gallery.videoReview.sequenceRippleHint'))
        }
        disabled={editing.blocked || !editing.canApply('cut', selection)}
        onClick={() => void editing.apply('cut', selection)}
      >
        <Scissors size={16} aria-hidden />
        {showLabels && <span>{cut}</span>}
      </ReviewButton>
      <ReviewButton
        label={background}
        className={buttonClass}
        data-ui={showLabels ? undefined : 'gallery.videoReview.sequenceBackground'}
        {...events('remove')}
        title={
          background +
          ' · ' +
          (scope
            ? scope.name + ' · ' + scope.clear
            : translate('gallery.videoReview.sequenceBackgroundHint'))
        }
        disabled={editing.blocked || !editing.canApply('background', selection)}
        onClick={() => void editing.apply('background', selection)}
      >
        <SquareDashed size={16} aria-hidden />
        {showLabels && <span>{background}</span>}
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
  const scope = intervalScope(editing, range);
  const speed =
    track && editing.canApply('speed', { kind: 'range', start: range.start, end: range.end });
  return (
    <>
      <ReviewInspectorColumns>
        {scope && !track?.locked && (
          <section
            className="sniptale-parameter-stack p-2 text-xs tabular-nums"
            data-review-interval-scope=""
          >
            <header className="flex flex-wrap items-center justify-between gap-2 font-medium">
              <span className="truncate" title={scope.name}>
                {scope.name}
              </span>
              <span className="shrink-0">{interval(scope.impact)}</span>
            </header>
            <div className="flex items-center gap-2">
              <Scissors size={14} className="shrink-0" aria-hidden />
              <span>{scope.ripple}</span>
            </div>
            {scope.gap > 0.5e-6 && (
              <p className="pl-5 text-[var(--sniptale-color-text-secondary)]">
                {translate('gallery.videoReview.cutGaps').replace(
                  '{duration}',
                  formatPreciseTime(scope.gap)
                )}
              </p>
            )}
            {scope.impact.cleared > 0 && (
              <div className="flex items-center gap-2">
                <SquareDashed size={14} className="shrink-0" aria-hidden />
                <span>{scope.clear}</span>
              </div>
            )}
            <LinkedScope
              compact
              heading={translate('gallery.videoReview.shiftLinks')}
              ripple={track && { trackId: track.id, from: scope.impact.start }}
              clips={scope.impact.later}
              range={{ start: scope.impact.end, end: Infinity }}
            />
            <LinkedScope
              heading={translate('gallery.videoReview.scopeInside')}
              clips={scope.impact.touched}
              range={scope.impact}
            />
          </section>
        )}
        {speed && track ? (
          <IntervalSpeed
            key={JSON.stringify([
              track.id,
              range.start,
              range.end,
              editing.mode,
              editing.sequence.tracks.map((entry) => entry.id),
              scope?.impact.touched.map(speedBasis),
            ])}
            editing={editing}
            track={track}
            range={range}
          />
        ) : !scope || track?.locked ? (
          <div className="sniptale-parameter-stack p-2 text-xs tabular-nums">
            {interval(range)}
            {track?.locked && (
              <p role="status">{translate('gallery.videoReview.trackEditBlocked')}</p>
            )}
          </div>
        ) : null}
      </ReviewInspectorColumns>
      <ReviewInspectorActionTray>
        <div className="review-inspector-actions">
          <ReviewSequenceIntervalActions editing={editing} range={range} showLabels />
        </div>
      </ReviewInspectorActionTray>
    </>
  );
}

function recordingPosition(span: { start: number; sourceStart: number }) {
  const origin =
    span.sourceStart > 0
      ? ' · ' +
        translate('gallery.videoReview.groupSourceStart').replace(
          '{time}',
          formatPreciseTime(span.sourceStart)
        )
      : '';
  return formatPreciseTime(span.start) + origin;
}

function coveredInterval(range: SequenceRange, layout: ReturnType<typeof speedLayout>) {
  return (
    interval(range) +
    ' → ' +
    interval({ start: layout.map(range.start, 'start'), end: layout.map(range.end, 'end') })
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
  const controls = useContext(SequenceControlsContext);
  const bounds = rangeSpeedMotion(owner, range);
  const [constant, setRate] = useState<SequenceClip['rate']>(first.rate);
  const [choice, setChoice] = useState<SpeedRamp | null>(null);
  const [draft, setDraft] = useState<SpeedRamp | null>(null);
  const [mics, setMics] = useState<string[]>([]);
  const exact =
    bounds && first.sourceStart === bounds.sourceStart && first.sourceEnd === bounds.sourceEnd;
  const cropped = exact ? croppedProfile(first) : undefined;
  const initial = bounds && speedMotion(bounds, first.rate, exact ? first.ramp : undefined);
  const selected = choice ?? initial;
  const proposal = draft ?? selected;
  // Showing the replacement controls does not itself flatten the captured phase.
  const retained = !draft && !choice && cropped;
  const rate = retained ? first.rate : (proposal?.profile.rate ?? constant);
  const ramp = retained ? retained.slice : proposal ? storedMotion(proposal) : undefined;
  const lane = controls?.focus.placementRows.current.get(owner.id);
  const primary = editing.sequence.sources.find((s) => s.id === first.sourceId)?.recording;
  const microphones =
    primary && bounds
      ? editing.sequence.sources.flatMap((source) => {
          if (
            source.recording?.groupId !== primary.groupId ||
            source.recording.role !== 'microphone'
          )
            return [];
          const firstTake = editing.sequence.sounds
            .filter((sound) => sound.sourceId === source.id)
            .sort((a, b) => a.start - b.start)[0];
          return firstTake ? [{ id: source.id, firstTake }] : [];
        })
      : [];
  const [audio, setAudio] = useState<'speed' | 'mute'>(first.audio?.speedMode ?? 'speed');
  const [tracks, setTracks] = useState([owner.id]);
  const [failed, setFailed] = useState(false);
  const rows = editing.sequence.tracks.flatMap((track, index) => {
    if (editing.mode === 'basic' && track.id !== owner.id) return [];
    const pieces = sequenceSpeedPieces(track, range, rate);
    return pieces.length ? [{ track, pieces, index }] : [];
  });
  const targets = rows.filter(({ track }) => tracks.includes(track.id));
  const audible =
    mics.length > 0 ||
    targets.some(({ pieces }) =>
      pieces.some(
        ({ clip }) =>
          !clip.audio?.detached &&
          editing.sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio
      )
    );
  let conflict: string | undefined;
  let microphoneChanged = false;
  const previews = new Map<string, ReturnType<typeof previewRecordingSpeed>>();
  const microphoneTimes = new Map<string, string>();
  if (editing.mode === 'advanced' || selected) {
    try {
      if (targets.length !== tracks.length) throw new RangeError('recording-member');
      const command = {
        range,
        rate,
        spacing: editing.mode === 'basic' ? ('ripple' as const) : editing.spacing,
        ...(ramp && { ramp }),
      };
      for (const { track, pieces } of targets) {
        const plan = previewRecordingSpeed(editing.sequence, owner, track, command);
        previews.set(track.id, plan);
        if (plan.ramp) {
          const updated = sequenceSpeedPieces(track, plan.range, rate, plan.ramp);
          for (const [index, piece] of updated.entries()) pieces[index] = piece;
        }
      }
      for (const id of mics) {
        if (editing.microphoneLocked) throw new RangeError('track-locked');
        const layout = previewMicrophoneSpeed(editing.sequence, owner, id, command);
        microphoneTimes.set(id, coveredInterval(layout.range, layout));
        microphoneChanged ||=
          layout.clocks.size > 0 ||
          editing.sequence.sounds.some(
            (sound) =>
              sound.sourceId === id &&
              sound.start < range.end &&
              clipEnd(sound) > range.start &&
              (sound.speedMode ?? 'speed') !== audio
          );
      }
    } catch (error) {
      conflict = speedConflict(error);
    }
  }
  const changed =
    microphoneChanged ||
    targets.some(({ track, pieces }) =>
      pieces.some(
        ({ clip }) =>
          clip.rate !== rate ||
          !sameReviewValue(clip.ramp, previews.get(track.id)?.ramp) ||
          (rate !== 1 && audible && (clip.audio?.speedMode ?? 'speed') !== audio)
      )
    );
  return (
    <div
      data-ui="gallery.videoReview.sequenceSpeed"
      role="group"
      aria-label={translate('gallery.videoReview.sequenceSpeedRange')}
      className="sniptale-parameter-stack p-2 text-xs"
    >
      {!bounds && <div className="text-xs">{translate('gallery.videoReview.rampContinuous')}</div>}
      {selected && bounds ? (
        <SpeedRampInspector
          id={owner.id}
          spacing={<SpeedSpacingField editing={editing} />}
          cropped={cropped}
          motion={selected}
          start={range.start}
          extent={bounds.duration}
          holds={
            rows
              .find((row) => row.track.id === owner.id)
              ?.pieces.flatMap((piece) => piece.clip.holds)
              .filter((hold) => hold.at >= bounds.sourceStart && hold.at < bounds.sourceEnd) ?? []
          }
          holdSeconds={bounds.holdSeconds}
          disabled={editing.blocked}
          audio={audio}
          audible={audible}
          onAudio={setAudio}
          lane={lane ? { element: lane, duration: editing.duration } : undefined}
          onChange={setChoice}
          onPreview={setDraft}
        />
      ) : (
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
      )}
      {!(selected && bounds) && <SpeedSpacingField editing={editing} />}
      {microphones.map(({ id, firstTake }) => (
        <div key={id} className="space-y-1">
          <ToggleField
            label={
              translate('gallery.videoReview.rampMicrophone') + ' · ' + recordingPosition(firstTake)
            }
            value={mics.includes(id)}
            disabled={editing.blocked}
            onChange={(yes) => setMics(yes ? [...mics, id] : mics.filter((item) => item !== id))}
          />
          {!conflict && microphoneTimes.has(id) && (
            <div className="tabular-nums" data-review-speed-mic={id}>
              {microphoneTimes.get(id)}
            </div>
          )}
        </div>
      ))}
      {rows.length > 1 && <p>{translate('gallery.videoReview.sequenceSpeedTracks')}</p>}
      {rows.map(({ track, pieces, index }) => {
        const enabled = targets.some((row) => row.track.id === track.id);
        const plan = !conflict && previews.get(track.id);
        const firstClip = track.clips[0];
        const recording = editing.sequence.sources.find(
          (source) => source.id === firstClip?.sourceId
        )?.recording;
        const linked =
          track.id !== owner.id && firstClip && primary && recording?.groupId === primary.groupId;
        const name =
          track.name ??
          (linked && recording?.role === 'camera'
            ? translate('gallery.videoReview.webcam')
            : translate('gallery.videoReview.sequenceTrack').replace(
                '{number}',
                String(index + 1)
              ));
        return (
          <div key={track.id} className="space-y-1">
            {rows.length > 1 && (
              <ToggleField
                label={linked ? name + ' · ' + recordingPosition(firstClip) : name}
                value={enabled}
                disabled={editing.blocked || (track.locked && !enabled) || owner.id === track.id}
                onChange={(yes) =>
                  setTracks(yes ? [...tracks, track.id] : tracks.filter((id) => id !== track.id))
                }
              />
            )}
            {plan && (
              <>
                <InspectorProjection {...plan} />
                {linked && (
                  <div className="tabular-nums">{coveredInterval(plan.range, plan.layout)}</div>
                )}
                {(plan.layout.count > 0 || plan.layout.removed.length > 0) && (
                  <SpeedImpact layout={plan.layout} />
                )}
              </>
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
      {conflict && <div role="status">{conflict}</div>}
      {failed && !conflict && (
        <div role="alert">{translate('gallery.videoReview.sequenceFailed')}</div>
      )}
      <ProductActionButton
        compact
        disabled={editing.blocked || !changed || !!conflict || !!draft}
        data-ui="gallery.videoReview.sequenceSpeedApply"
        onClick={async () => {
          const args = [range, targets.map(({ track }) => track.id), rate, audio] as const;
          const accepted =
            ramp || mics.length
              ? await editing.changeRangeSpeed(...args, ramp, mics)
              : await editing.changeRangeSpeed(...args);
          setFailed(!accepted);
        }}
      >
        {translate(
          [...previews.values()].some((plan) => plan.layout.removed.length > 0)
            ? 'gallery.videoReview.placeOverwrite'
            : 'gallery.videoReview.sequenceSpeedApply'
        )}
      </ProductActionButton>
    </div>
  );
}
