import { formatPreciseTime } from '../library-preview/time-format';
import { LayerStyleFields } from './layer-style';
import { Fragment, useContext, useState, type KeyboardEvent } from 'react';
import { ProductDropdownDivider } from '@sniptale/ui/product-menus/dropdown';
import { ReviewCommandMenuContext } from './selection-command-slots';
import {
  Crop,
  Timer,
  Blend,
  Clock3,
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
  ReviewInspectorColumn,
  ReviewInspectorColumns,
  ReviewInspectorSections,
  reviewInspectorActions,
} from './inspector-sections';
import { ClipFadeField, SequenceJoinInspector, trackSeams } from './sequence-join';
import { ReviewJoinFields } from './selected-properties';
import { clipEnd } from '../../features/video/review/montage/clock';
import { NumericRow, PanelSection, StatusRow } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import { ReviewIntervalHintContext } from './interval-timing';
import { LinkedScope } from './sequence-operation';
import { ReviewSequenceClipTiming } from './sequence-editing';
import { SequenceClipSound } from './sequence-audio';
import { SequenceClipFraming, SequenceGroupFraming } from './sequence-framing';
import { SequenceControlsContext } from './sequence-controls';
import { clipCommands } from './sequence-clip';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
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

function ClipHint({ controls, clip }: { controls: Controls; clip: NonNullable<Controls['clip']> }) {
  const sources = controls.sequence.sources;
  const name = useSourceNames(sources);
  const index = sources.findIndex((source) => source.id === clip.sourceId);
  const file = sources[index];
  const fallback = `${translate('gallery.videoReview.fragmentFile')} ${index + 1}`;
  const filename = file && name(file, index, fallback);
  const title = clip.still ? filename?.replace(/\.webm$/i, '') : filename;
  const sound =
    file &&
    !clip.still &&
    (!file.hasAudio || clip.audio?.detached) &&
    translate(
      file.hasAudio
        ? 'gallery.videoReview.sequenceSoundDetached'
        : 'gallery.videoReview.sequenceNoAudio'
    );
  return (
    <ReviewInterval
      timeBasis="result"
      start={clip.start}
      end={clipEnd(clip)}
      sourceHint={[title, sound].filter(Boolean).join('\n')}
    />
  );
}

const clampValue = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function ClipActionButtons({ itemGroups }: Pick<ReturnType<typeof clipCommands>, 'itemGroups'>) {
  const menu = useContext(ReviewCommandMenuContext);
  return itemGroups.map((items, index) => (
    <Fragment key={items[0]!.label}>
      {menu && index > 0 && (
        <div role="separator">
          <ProductDropdownDivider />
        </div>
      )}
      {items.map((item) => (
        <ReviewButton
          key={item.label}
          label={item.label}
          leadingIcon={item.icon}
          className={item.destructive ? reviewDeleteButtonClassName : reviewTextButtonClassName}
          disabled={item.disabled ?? false}
          {...(item.preview ? { onFocus: item.preview, onPointerEnter: item.preview } : {})}
          onClick={() => void item.run()}
        />
      ))}
    </Fragment>
  ));
}

/** Numeric alternatives address the same clip and use the same commands as the timeline handles. */
export function ReviewSequenceClipInspector() {
  const controls = useContext(SequenceControlsContext);
  const hintOwner = useContext(ReviewIntervalHintContext);
  const [draft, setDraft] = useState<{ id: string; key: string; value: number } | null>(null);
  const track = controls?.track;
  const clip = controls?.clip;
  if (!controls || !track || !clip) return null;
  const actions = clipCommands({ controls, track, clip });
  if (actions.group && controls.cuts?.mode !== 'basic') {
    const { members, start, end } = actions.group;
    return (
      <div data-ui="gallery.videoReview.sequenceGroup" className="sniptale-parameter-stack">
        <ReviewInterval timeBasis="result" start={start} end={end} />
        {controls.failed && (
          <p role="alert" className="review-inspector-notice">
            {translate('gallery.videoReview.sequenceClipConflict')}
          </p>
        )}
        <ReviewInspectorColumns>
          <ReviewInspectorColumn>
            <LinkedScope clips={members.map((member) => member.clip)} />
            <PanelSection
              label={
                <span className="inline-flex items-center gap-2">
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
                      <span className="min-w-0 text-[var(--sniptale-color-text-primary)] [overflow-wrap:anywhere]">
                        {owner.name ??
                          translate('gallery.videoReview.sequenceTrack').replace(
                            '{number}',
                            String(controls.sequence.tracks.indexOf(owner) + 1)
                          )}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
                        −{formatPreciseTime(length)}
                      </span>
                    </div>
                  );
                })}
                <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
                  {translate('gallery.videoReview.groupCutScope')}
                </p>
              </div>
            </PanelSection>
          </ReviewInspectorColumn>
          <PanelSection label={translate('gallery.videoReview.framingTitle')}>
            <SequenceGroupFraming controls={controls} members={members} />
          </PanelSection>
        </ReviewInspectorColumns>
        <ReviewInspectorActionTray>
          <div className="review-inspector-actions">
            <ClipActionButtons itemGroups={actions.itemGroups} />
          </div>
        </ReviewInspectorActionTray>
      </div>
    );
  }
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
  if (clip.cut) return <ReviewSequenceClipTiming clip={clip} editing={controls.cuts} />;
  const basic = controls.cuts?.mode === 'basic';
  // A trim must leave a millisecond of source and cannot cross a hold.
  let maxSourceStart = Math.max(clip.sourceStart, clip.sourceEnd - 0.001);
  let minSourceEnd = Math.min(clip.sourceEnd, clip.sourceStart + 0.001);
  for (const hold of clip.holds) {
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
  const additionalControls = (
    <>
      <LinkedScope clips={[clip]} />
      {!basic && (
        <ReviewDetails
          label={translate(
            clip.still
              ? 'videoEditor.sidebar.inspectorExactPlacement'
              : 'gallery.videoReview.clipTimingExact'
          )}
          preferenceId={clip.still ? 'sequence-still:placement' : 'group:source'}
        >
          <div className="sniptale-parameter-stack">
            {(clip.still ? fields.slice(0, 1) : fields).map(row)}
          </div>
        </ReviewDetails>
      )}
    </>
  );
  // The host title can expose timing on hover without another visible row.
  const hint = hintOwner && <ClipHint controls={controls} clip={clip} />;
  const framing = {
    id: 'clip-framing',
    label: translate('gallery.videoReview.framingTitle'),
    icon: Crop,
    content: <SequenceClipFraming key={clip.id} controls={controls} track={track} clip={clip} />,
  };
  const mainFields = (
    <div className="sniptale-parameter-stack">
      {clip.still && !basic && framing.content}
      {!clip.still && controls.cuts?.track ? (
        <ReviewSequenceClipTiming
          clip={clip}
          editing={controls.cuts}
          additionalControls={additionalControls}
        />
      ) : (
        additionalControls
      )}
    </div>
  );
  if (basic)
    return (
      <>
        {hint}
        {clip.still && (
          <StatusRow
            label={translate('gallery.preview.duration')}
            value={formatPreciseTime(clipEnd(clip) - clip.start)}
          />
        )}
        {mainFields}
      </>
    );
  const timing = {
    id: 'timing',
    label: translate('videoEditor.sidebar.inspectorGroupTiming'),
    icon: Clock3,
  };
  const editableSound = actions.source?.hasAudio && !clip.audio?.detached;
  return (
    <div data-ui="gallery.videoReview.sequenceProperties" className="min-w-0">
      {hint}
      {controls.failed ? (
        <p role="alert" className="review-inspector-notice">
          {translate('gallery.videoReview.sequenceClipConflict')}
        </p>
      ) : null}
      <ReviewInspectorSections
        secondColumnFrom={clip.still ? 'clip-fades' : 'clip-framing'}
        sections={[
          { ...(clip.still ? framing : timing), content: mainFields },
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
          ...(clip.still ? [] : [framing]),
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
          {
            id: 'layer-style',
            label: translate('gallery.videoReview.layerTrack'),
            icon: Layers2,
            content: (
              <div className="sniptale-parameter-stack">
                <LayerStyleFields
                  target={{
                    id: track.id,
                    graphicTrack: null,
                    ...(track.layerStyle ? { layerStyle: track.layerStyle } : {}),
                  }}
                  lane={
                    controls.resource?.session.getSnapshot().document.advancedContent
                      .annotationEffects
                  }
                  disabled={actions.blocked}
                  onChange={(value) =>
                    controls.apply({ kind: 'layer-style', trackId: track.id, value })
                  }
                />
              </div>
            ),
          },
          reviewInspectorActions(<ClipActionButtons itemGroups={actions.itemGroups} />),
        ]}
      />
    </div>
  );
}
