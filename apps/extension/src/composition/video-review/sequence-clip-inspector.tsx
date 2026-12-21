import { useContext, useState } from 'react';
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
import { useSourceNames } from './project-sources';
import { ReviewInspectorSections } from './inspector-sections';
import { ClipFadeField, SequenceJoinInspector, trackSeams } from './sequence-join';
import { ReviewJoinFields } from './selected-properties';
import { clipEnd } from '../../features/video/review/montage/clock';
import { NumericRow } from '../../ui/compact-inspector-controls';
import { formatNumber, translate } from '../../platform/i18n';
import { LinkedScope } from './sequence-operation';
import { ReviewSequenceClipTiming } from './sequence-editing';
import { SequenceClipSound } from './sequence-audio';
import { SequenceControlsContext } from './sequence-controls';
import { clipCommands } from './sequence-clip';
import { ReviewInterval, reviewTimeLabel } from './controls';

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
  const number = track.clips.indexOf(clip) + 1;
  return {
    family: 'sequence-clip',
    icon: clip.still ? Image : Film,
    key: JSON.stringify(['clip', track.id, clip.id]),
    label: translate(
      clip.still ? 'gallery.videoReview.sequenceStill' : 'gallery.videoReview.sequenceClip'
    ).replace('{number}', String(number)),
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
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 truncate font-medium" title={title}>
        {title}
      </span>
      <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
        {formatNumber(clipEnd(clip) - clip.start, { maximumFractionDigits: 3 })}{' '}
        {translate('gallery.videoReview.sequenceSeconds')}
      </span>
      <ReviewInterval timeBasis="result" start={clip.start} end={clipEnd(clip)} />
    </div>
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
        <h3 className="text-xs font-medium">
          {translate('gallery.videoReview.sequenceGroupCount').replace(
            '{count}',
            String(members.length)
          )}{' '}
          · {reviewTimeLabel(start)}–{reviewTimeLabel(end)}
        </h3>
        <LinkedScope clips={members.map((member) => member.clip)} />
        <div
          className="flex items-center gap-2 text-xs font-medium text-[var(--sniptale-color-text-secondary)]"
          title={translate('gallery.videoReview.groupCutScope')}
        >
          <Scissors size={14} aria-hidden />
          {translate('gallery.videoReview.groupRippleAmount')}
        </div>
        {[...new Set(members.map(({ track }) => track))].map((owner) => {
          const selected = members.filter((member) => member.track === owner);
          const length = selected.reduce(
            (sum, item) => sum + (clipEnd(item.clip) - item.clip.start),
            0
          );
          return (
            <div key={owner.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate">
                {owner.name ??
                  translate('gallery.videoReview.sequenceTrack').replace(
                    '{number}',
                    String(controls.sequence.tracks.indexOf(owner) + 1)
                  )}
              </span>
              <span className="shrink-0 tabular-nums">−{reviewTimeLabel(length)}</span>
            </div>
          );
        })}
        {locked && <p className="text-xs">{translate('gallery.videoReview.trackEditBlocked')}</p>}
        {controls.failed && (
          <p role="alert" className="text-xs">
            {translate('gallery.videoReview.sequenceClipConflict')}
          </p>
        )}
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
        <ClipSummary controls={controls} clip={clip} />
        {timing}
        <LinkedScope clips={[clip]} />
      </div>
    );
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
      max: clip.sourceEnd,
      commit: (at: number) => actions.trim('start', at),
    },
    {
      key: 'end',
      label: translate('gallery.videoReview.sequenceTrimEnd'),
      value: clip.sourceEnd,
      max: actions.source?.duration,
      commit: (at: number) => actions.trim('end', at),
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
  const row = (field: (typeof fields)[number]) => (
    <NumericRow
      key={field.key}
      appearance="plain"
      label={field.label}
      className="w-full"
      disabled={actions.blocked}
      unit="s"
      min={field.min ?? 0}
      max={field.max}
      step={0.01}
      precision={3}
      value={draft?.id === clip.id && draft.key === field.key ? draft.value : field.value}
      onPreviewValue={(value) => setDraft({ id: clip.id, key: field.key, value })}
      onCancelValue={() => setDraft(null)}
      onCommitValue={(value) => {
        setDraft(null);
        field.commit(value);
      }}
    />
  );
  const editableSound = actions.source?.hasAudio && !clip.audio?.detached;
  const timingFields = (
    <div className="sniptale-parameter-stack">
      {row(fields[0]!)}
      {clip.still && (
        <NumericRow
          appearance="plain"
          label={translate('gallery.videoReview.presentationDuration')}
          unit="s"
          disabled={actions.blocked}
          min={0.01}
          max={172800}
          step={0.1}
          precision={3}
          value={
            draft?.id === clip.id && draft.key === 'duration'
              ? draft.value
              : clipEnd(clip) - clip.start
          }
          onPreviewValue={(value) => setDraft({ id: clip.id, key: 'duration', value })}
          onCancelValue={() => setDraft(null)}
          onCommitValue={(value) => {
            setDraft(null);
            actions.trim('end', clip.start + value);
          }}
        />
      )}
      {timing}
      <LinkedScope clips={[clip]} />
      {!clip.still && !editableSound && (
        <SequenceClipSound controls={controls} clip={clip} track={track} />
      )}
    </div>
  );
  return (
    <div data-ui="gallery.videoReview.sequenceProperties" className="min-w-0">
      {controls.failed ? (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.sequenceClipConflict')}
        </p>
      ) : null}
      <div className="px-2 py-2">
        <ClipSummary controls={controls} clip={clip} />
      </div>
      <ReviewInspectorSections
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
              <div className="sniptale-parameter-stack">
                <ClipFadeField controls={controls} track={track} clip={clip} edge="start" />
                <ClipFadeField controls={controls} track={track} clip={clip} edge="end" />
              </div>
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
                    <div className="sniptale-parameter-stack">
                      {row(fields[1]!)}
                      {row(fields[2]!)}
                      {row(fields[3]!)}
                    </div>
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
        ]}
      />
    </div>
  );
}
