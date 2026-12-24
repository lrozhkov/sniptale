import { useContext, useState, type KeyboardEvent } from 'react';
import {
  ScanLine,
  Timer,
  Blend,
  Clock3,
  Film,
  Image,
  Layers2,
  LayoutDashboard,
  Scissors,
  Volume2,
} from 'lucide-react';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { Controls } from './sequence-controls';
import { sequenceClipIdentity, useSourceNames } from './project-sources';
import {
  ReviewInspectorActionTray,
  ReviewInspectorColumns,
  ReviewInspectorSections,
  reviewInspectorActions,
} from './inspector-sections';
import { ClipFadeField, SequenceJoinInspector, trackSeams } from './sequence-join';
import { ReviewJoinFields } from './selected-properties';
import { clipEnd } from '../../features/video/review/montage/clock';
import { NumericRow, PanelSection } from '../../ui/compact-inspector-controls';
import { formatNumber, translate } from '../../platform/i18n';
import { LinkedScope } from './sequence-operation';
import { ReviewSequenceClipTiming } from './sequence-editing';
import { SequenceClipSound } from './sequence-audio';
import { SequenceControlsContext } from './sequence-controls';
import { clipCommands } from './sequence-clip';
import {
  ClipIntervalStrip,
  ReviewButton,
  ReviewInterval,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
} from './controls';

/** Selection and its inspector must describe the same item, including after Undo. */
export function sequenceInspectorItem(
  sequence: ReviewSequence | undefined,
  focus: Controls['focus'],
  mode: string,
  range?: Controls['range']
) {
  const track = sequence?.tracks.find((item) => item.id === focus.trackId);
  if (!sequence || !track || (mode === 'advanced' && focus.styleLane)) return;
  if (range && !focus.clipId && focus.positionId === undefined)
    return {
      family: 'sequence-interval',
      label: translate('gallery.videoReview.range'),
      icon: Timer,
      key: JSON.stringify(['interval', track.id, range.start, range.end]),
    };
  if (focus.positionId !== undefined && mode === 'advanced')
    return {
      family: 'sequence-position',
      label: translate(
        track.webcam?.enabled
          ? 'gallery.videoReview.webcamPosition'
          : 'gallery.videoReview.sequenceArrangement'
      ),
      icon: LayoutDashboard,
      key: JSON.stringify([
        'composition',
        track.webcam?.enabled ? track.id : null,
        focus.positionId,
      ]),
    };
  const clip = track.clips.find((item) => item.id === focus.clipId);
  if (!clip) return;
  if (focus.group && mode === 'advanced')
    return {
      family: 'sequence-group',
      label: translate('gallery.videoReview.sequenceGroupCount').replace(
        '{count}',
        String(focus.group.selected.size)
      ),
      icon: Layers2,
      key: JSON.stringify(['group', ...focus.group.selected]),
    };
  if (focus.leftId) {
    if (
      mode !== 'advanced' ||
      !trackSeams(track).some((pair) => pair.left.id === focus.leftId && pair.right.id === clip.id)
    )
      return;
    return {
      family: 'sequence-join',
      icon: Blend,
      label: translate('gallery.videoReview.transitionMode'),
      key: JSON.stringify(['seam', track.id, focus.leftId, clip.id]),
    };
  }
  if (clip.cut)
    return {
      family: 'sequence-cut',
      icon: Scissors,
      key: JSON.stringify(['cut', clip.cut.id]),
      label: translate(
        clip.cut.mode === 'background'
          ? 'gallery.videoReview.sequenceBackground'
          : 'gallery.videoReview.cutLabel'
      ),
    };
  return {
    family: 'sequence-clip',
    ...sequenceClipIdentity(clip.still, track.clips.indexOf(clip)),
    key: JSON.stringify(['clip', track.id, clip.id]),
  };
}

function ClipSummary({
  controls,
  clip,
}: {
  controls: Controls;
  clip: NonNullable<Controls['clip']>;
}) {
  const sources = controls.sequence.sources;
  const name = useSourceNames(sources);
  const index = sources.findIndex((source) => source.id === clip.sourceId);
  const file = sources[index];
  if (!file) return null;
  const title = clip.still ? name(file, index).replace(/\.webm$/i, '') : name(file, index);
  const Icon = clip.still ? Image : Film;
  return (
    <div
      className="flex min-h-9 min-w-0 items-center gap-2 rounded-[var(--sniptale-editor-radius,6px)]
        border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]
        px-2.5 py-1.5 text-xs"
    >
      <Icon
        size={15}
        aria-hidden
        className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
      />
      <span
        className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--sniptale-color-text-primary)]"
        title={title}
      >
        {title}
      </span>
      <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
        {formatNumber(clipEnd(clip) - clip.start, { maximumFractionDigits: 3 })}{' '}
        {translate('gallery.videoReview.sequenceSeconds')}
      </span>
    </div>
  );
}

const clampValue = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function ClipActionButtons({ items }: Pick<ReturnType<typeof clipCommands>, 'items'>) {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <ReviewButton
            key={item.label}
            label={item.label}
            className={item.destructive ? reviewDeleteButtonClassName : reviewTextButtonClassName}
            disabled={item.disabled ?? false}
            {...(item.preview ? { onFocus: item.preview, onPointerEnter: item.preview } : {})}
            onClick={() => void item.run()}
          >
            <Icon size={15} aria-hidden />
            <span>{item.label}</span>
          </ReviewButton>
        );
      })}
    </>
  );
}

/** Numeric alternatives address the same clip and use the same commands as the timeline handles. */
export function ReviewSequenceClipInspector() {
  const controls = useContext(SequenceControlsContext);
  const [draft, setDraft] = useState<{ id: string; key: string; value: number } | null>(null);
  const track = controls?.track;
  const clip = controls?.clip;
  if (!controls || !track || !clip) return null;
  const actions = clipCommands({ controls, track, clip });
  if (actions.group && controls.cuts?.mode !== 'basic') {
    const { members, start, end, locked } = actions.group;
    return (
      <div data-ui="gallery.videoReview.sequenceGroup" className="sniptale-parameter-stack">
        <ReviewInterval timeBasis="result" start={start} end={end} />
        <PanelSection
          label={translate('gallery.videoReview.sequenceGroupCount').replace(
            '{count}',
            String(members.length)
          )}
          value={`${reviewTimeLabel(start)}–${reviewTimeLabel(end)}`}
        >
          <div className="sniptale-parameter-stack">
            <ClipIntervalStrip
              start={start}
              end={end}
              totalDuration={controls.duration}
              maxEnd={controls.duration}
              disabled
            />
          </div>
        </PanelSection>
        <LinkedScope clips={members.map((member) => member.clip)} />
        <PanelSection
          label={
            <span
              className="inline-flex items-center gap-2"
              title={translate('gallery.videoReview.groupCutScope')}
            >
              <Scissors size={14} aria-hidden />
              <span>{translate('gallery.videoReview.groupRippleAmount')}</span>
            </span>
          }
        >
          <div className="sniptale-parameter-stack">
            {[...new Set(members.map(({ track }) => track))].map((owner) => {
              const selected = members.filter((member) => member.track === owner);
              const length = selected.reduce(
                (sum, item) => sum + (clipEnd(item.clip) - item.clip.start),
                0
              );
              return (
                <div
                  key={owner.id}
                  className="flex min-h-7 items-center justify-between gap-2 text-xs"
                >
                  <span className="truncate text-[var(--sniptale-color-text-primary)]">
                    {owner.name ??
                      translate('gallery.videoReview.sequenceTrack').replace(
                        '{number}',
                        String(controls.sequence.tracks.indexOf(owner) + 1)
                      )}
                  </span>
                  <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
                    −{reviewTimeLabel(length)}
                  </span>
                </div>
              );
            })}
          </div>
        </PanelSection>
        {locked && (
          <p className="review-inspector-notice">
            {translate('gallery.videoReview.trackEditBlocked')}
          </p>
        )}
        {controls.failed && (
          <p role="alert" className="review-inspector-notice">
            {translate('gallery.videoReview.sequenceClipConflict')}
          </p>
        )}
        <ReviewInspectorActionTray>
          <div className="review-inspector-actions">
            <ClipActionButtons items={actions.items} />
          </div>
        </ReviewInspectorActionTray>
      </div>
    );
  }
  const timing = controls.cuts ? (
    <ReviewSequenceClipTiming clip={clip} editing={controls.cuts} />
  ) : null;
  if (controls.focus.leftId) {
    const seam = trackSeams(track).find(
      (pair) => pair.left.id === controls.focus.leftId && pair.right.id === clip.id
    );
    if (seam && controls.cuts?.mode !== 'basic')
      return (
        <SequenceJoinInspector
          controls={controls}
          track={track}
          seam={seam}
          Fields={ReviewJoinFields}
        />
      );
    return null;
  }
  if (clip.cut) return timing;
  if (controls.cuts?.mode === 'basic')
    return (
      <div className="sniptale-parameter-stack">
        <ReviewInterval timeBasis="result" start={clip.start} end={clipEnd(clip)} />
        <PanelSection label={translate('gallery.videoReview.interval')}>
          <div className="sniptale-parameter-stack">
            <ClipSummary controls={controls} clip={clip} />
            <ClipIntervalStrip
              start={clip.start}
              end={clipEnd(clip)}
              totalDuration={controls.duration}
              maxEnd={controls.duration}
              disabled
            />
          </div>
        </PanelSection>
        {!clip.still && timing && (
          <PanelSection label={translate('gallery.videoReview.speedMode')}>
            <div className="sniptale-parameter-stack">{timing}</div>
          </PanelSection>
        )}
        <LinkedScope clips={[clip]} />
      </div>
    );
  // Source fields are precise to a millisecond. A trim cannot cross a hold,
  // and a hold adds its full duration regardless of playback speed.
  let maxSourceStart = Math.max(clip.sourceStart, clip.sourceEnd - 0.001);
  let minSourceEnd = Math.min(clip.sourceEnd, clip.sourceStart + 0.001);
  let holdTime = 0;
  for (const hold of clip.holds) {
    holdTime += hold.duration;
    maxSourceStart = Math.min(maxSourceStart, hold.at);
    minSourceEnd = Math.max(minSourceEnd, hold.at);
  }
  const maxSourceEnd = Math.max(clip.sourceEnd, actions.source?.duration ?? clip.sourceEnd);
  const fields = [
    {
      key: 'move',
      label: translate('gallery.videoReview.sequenceMove'),
      value: clip.start,
      max: controls.duration,
      commit: (time: number) => actions.move(time),
    },
    {
      key: 'start',
      label: translate('gallery.videoReview.sequenceTrimStart'),
      value: clip.sourceStart,
      max: maxSourceStart,
      commit: (at: number) => actions.trim('start', Math.min(at, maxSourceStart)),
    },
    {
      key: 'end',
      label: translate('gallery.videoReview.sequenceTrimEnd'),
      value: clip.sourceEnd,
      min: minSourceEnd,
      max: maxSourceEnd,
      commit: (at: number) => actions.trim('end', clampValue(at, minSourceEnd, maxSourceEnd)),
    },
    {
      key: 'sync',
      label: translate('gallery.videoReview.sequenceSync'),
      value: clip.syncOffset ?? 0,
      min: -86400,
      max: 86400,
      commit: (seconds: number) =>
        controls.apply({
          kind: 'sync',
          trackId: track.id,
          clipId: clip.id,
          seconds,
        }),
    },
  ];
  const handleFastStep = (
    event: KeyboardEvent<HTMLDivElement>,
    current: number,
    min: number,
    max: number | undefined,
    commit: (next: number) => void
  ) => {
    if (
      actions.blocked ||
      (event.key !== 'PageUp' && event.key !== 'PageDown') ||
      !(event.target instanceof HTMLInputElement)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const upper = max ?? Infinity;
    const next = clampValue(
      Math.round((current + (event.key === 'PageUp' ? 1 : -1)) * 1000) / 1000,
      min,
      upper
    );
    setDraft(null);
    commit(next);
  };
  const row = (field: (typeof fields)[number]) => {
    const min = field.min ?? 0;
    const value = draft?.id === clip.id && draft.key === field.key ? draft.value : field.value;
    return (
      <div
        key={field.key}
        onKeyDownCapture={(event) => handleFastStep(event, value, min, field.max, field.commit)}
      >
        <NumericRow
          appearance="plain"
          enterBehavior="blur"
          stepperPlacement="sides"
          label={field.label}
          className="w-full"
          disabled={actions.blocked}
          unit="s"
          min={min}
          max={field.max}
          step={0.01}
          precision={3}
          value={value}
          onPreviewValue={(next) => setDraft({ id: clip.id, key: field.key, value: next })}
          onCancelValue={() => setDraft(null)}
          onCommitValue={(next) => {
            setDraft(null);
            field.commit(next);
          }}
        />
      </div>
    );
  };
  const editableSound = actions.source?.hasAudio && !clip.audio?.detached;
  const rate = clip.rate > 0 ? clip.rate : 1;
  const currentEnd = clipEnd(clip);
  const currentDuration = Math.max(0, currentEnd - clip.start);
  const exactMinVideoDuration = holdTime + (minSourceEnd - clip.sourceStart) / rate;
  const minVideoDuration = Math.min(currentDuration, Math.max(0.01, exactMinVideoDuration));
  const maxStillEnd = Math.max(controls.duration, currentEnd + 10);
  const maxVideoEnd = currentEnd + (maxSourceEnd - clip.sourceEnd) / rate;
  const durationValue =
    draft?.id === clip.id && draft.key === 'duration' ? draft.value : currentDuration;
  const timingFields = (
    <ReviewInspectorColumns>
      <PanelSection label={translate('gallery.videoReview.interval')}>
        <div className="sniptale-parameter-stack">
          <ClipSummary controls={controls} clip={clip} />
          <ClipIntervalStrip
            start={clip.start}
            end={currentEnd}
            totalDuration={controls.duration}
            minDuration={clip.still ? undefined : minVideoDuration}
            maxEnd={clip.still ? maxStillEnd : maxVideoEnd}
            disabled={actions.blocked}
            onMove={(time) => actions.move(time)}
            onTrimEnd={(nextEnd) => {
              if (clip.still) {
                actions.trim('end', nextEnd);
              } else {
                const nextSourceEnd = clampValue(
                  clip.sourceStart + (nextEnd - clip.start - holdTime) * rate,
                  minSourceEnd,
                  maxSourceEnd
                );
                actions.trim('end', nextSourceEnd);
              }
            }}
          />
          {row(fields[0]!)}
          {clip.still && (
            <div
              onKeyDownCapture={(event) =>
                handleFastStep(event, durationValue, 0.01, 172800, (next) =>
                  actions.trim('end', clip.start + next)
                )
              }
            >
              <NumericRow
                appearance="plain"
                enterBehavior="blur"
                stepperPlacement="sides"
                label={translate('gallery.videoReview.presentationDuration')}
                unit="s"
                disabled={actions.blocked}
                min={0.01}
                max={172800}
                step={0.1}
                precision={3}
                value={durationValue}
                onPreviewValue={(value) => setDraft({ id: clip.id, key: 'duration', value })}
                onCancelValue={() => setDraft(null)}
                onCommitValue={(value) => {
                  setDraft(null);
                  actions.trim('end', clip.start + value);
                }}
              />
            </div>
          )}
        </div>
      </PanelSection>
      {!clip.still && timing && (
        <PanelSection label={translate('gallery.videoReview.speedMode')}>
          <div className="sniptale-parameter-stack">{timing}</div>
        </PanelSection>
      )}
      <LinkedScope clips={[clip]} />
      {!clip.still && !editableSound && (
        <PanelSection label={translate('videoEditor.sidebar.inspectorGroupAudio')}>
          <SequenceClipSound controls={controls} clip={clip} track={track} />
        </PanelSection>
      )}
    </ReviewInspectorColumns>
  );
  return (
    <div data-ui="gallery.videoReview.sequenceProperties" className="min-w-0">
      <ReviewInterval timeBasis="result" start={clip.start} end={clipEnd(clip)} />
      {controls.failed ? (
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.sequenceClipConflict')}
        </p>
      ) : null}
      <ReviewInspectorSections
        secondColumnFrom="audio"
        sections={[
          {
            id: 'timing',
            label: translate('videoEditor.sidebar.inspectorGroupTiming'),
            icon: Clock3,
            content: timingFields,
          },
          {
            id: 'clip-fades',
            label: translate('gallery.videoReview.clipFades'),
            icon: Blend,
            content: (
              <ReviewInspectorColumns>
                <ClipFadeField controls={controls} track={track} clip={clip} edge="start" />
                <ClipFadeField controls={controls} track={track} clip={clip} edge="end" />
              </ReviewInspectorColumns>
            ),
          },
          ...(clip.still
            ? []
            : [
                {
                  id: 'source',
                  label: translate('videoEditor.sidebar.inspectorSourceBounds'),
                  icon: ScanLine,
                  content: (
                    <ReviewInspectorColumns>
                      <PanelSection label={translate('videoEditor.sidebar.inspectorSourceBounds')}>
                        <div className="sniptale-parameter-stack">
                          {row(fields[1]!)}
                          {row(fields[2]!)}
                          {row(fields[3]!)}
                        </div>
                      </PanelSection>
                    </ReviewInspectorColumns>
                  ),
                },
              ]),
          ...(editableSound
            ? [
                {
                  id: 'audio',
                  label: translate('videoEditor.sidebar.inspectorGroupAudio'),
                  icon: Volume2,
                  content: (
                    <SequenceClipSound
                      key={clip.id}
                      controls={controls}
                      clip={clip}
                      track={track}
                    />
                  ),
                },
              ]
            : []),
          reviewInspectorActions(<ClipActionButtons items={actions.items} />),
        ]}
      />
    </div>
  );
}
