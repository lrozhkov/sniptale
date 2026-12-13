import { useState } from 'react';
import { evaluateCursorMotion } from '../../../../../features/video/project/cursor-motion';
import {
  getVideoClipSourceTime,
  getVideoClipInteractionTime,
} from '../../../../../features/video/project/timeline/rate';
import type { VideoProjectVideoClip } from '../../../../../features/video/project/types';
import { isVideoProjectUtilityLaneLocked } from '../../../../../features/video/project/utility-lanes';
import {
  resolveEffectiveQuickEditCursorAppearance,
  resolveReviewCursorHistoryCapability,
} from '../../../../../features/video/review/advanced/cursor-appearance';
import { translate } from '../../../../../platform/i18n';
import { CursorAppearanceFields, CursorStyleFields } from '../../../../../ui/cursor-style-fields';
import {
  NumericRow,
  SelectField,
  SegmentedRow,
  ToggleField,
} from '../../../../../ui/compact-inspector-controls';
import type { SourceCursorEdit } from '../../../../contracts/commands/patches';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { InspectorActionButton } from '../shared/actions';
import { InspectorDetails } from '../shared/details';

type Props = Pick<WorkspaceSidebarSelectionPanelProps, 'project' | 'onEditMediaClip'> &
  Partial<Pick<WorkspaceSidebarSelectionPanelProps, 'currentTime'>> & {
    clip: VideoProjectVideoClip;
    locked: boolean;
  };
type Motion = SourceCursorEdit['cursorMotions'][number];

export function SourceCursor(props: Props) {
  return (
    <InspectorDetails
      preferenceId="media-frame:source-cursor"
      label={translate('gallery.videoReview.cursorMotionTrack')}
    >
      {(open) => (open ? <CursorControls {...props} /> : null)}
    </InspectorDetails>
  );
}

function CursorControls(props: Props) {
  const { clip, project } = props;
  const [picked, pick] = useState<string>();
  const sourceInstanceId = clip.sourceInstanceId ?? clip.id;
  const owner = project.sourceInteractionDocuments?.find(
    (item) =>
      item.binding.assetId === clip.assetId && item.binding.sourceInstanceId === sourceInstanceId
  );
  const previous = owner && {
    cursorEnabled: owner.cursorEnabled,
    cursorMotions: owner.cursorMotions,
    ...(owner.cursorAppearance ? { cursorAppearance: owner.cursorAppearance } : {}),
  };
  const current = previous ?? { cursorEnabled: true, cursorMotions: [] };
  const motions = current.cursorMotions;
  const track = project.cursorTrack;
  const group = track?.sourceObservations?.find(
    (item) => item.sourceInstanceId === sourceInstanceId
  );
  const capability = resolveReviewCursorHistoryCapability(
    track && group
      ? {
          cursorTrack: { ...track, samples: group.samples },
          cursorTrajectory: group.trajectory,
          signals: [],
          actionEvents: [],
        }
      : undefined
  );
  const locked =
    props.locked || !props.onEditMediaClip || isVideoProjectUtilityLaneLocked(project, 'actions');
  const save = (patch: Partial<SourceCursorEdit>) => {
    if (!locked)
      props.onEditMediaClip?.(clip.id, {
        kind: 'source-cursor',
        sourceInstanceId,
        previous,
        value: { ...current, ...patch },
      });
  };
  const now = props.currentTime ?? clip.startTime;
  const result = clip.sourceInteractionTiming !== undefined;
  const timeAt = (time: number) =>
    result ? getVideoClipInteractionTime(clip, time) : getVideoClipSourceTime(clip, time);
  const start = timeAt(now);
  const end = Math.min(
    timeAt(Math.min(now + 2, clip.startTime + clip.duration)),
    ...motions
      .filter((item) => (item.timeDomain === 'result') === result && item.start > start)
      .map((item) => item.start)
  );
  const timeOf = (item: Motion) =>
    item.timeDomain === 'result'
      ? getVideoClipInteractionTime(clip, now)
      : getVideoClipSourceTime(clip, now);
  const active = motions.find((item) => timeOf(item) >= item.start && timeOf(item) < item.end);
  const motion = motions.find((item) => item.id === picked) ?? active ?? motions[0];
  function add() {
    const { shape, size, color, outline, shadow } = resolveEffectiveQuickEditCursorAppearance(
      current.cursorAppearance,
      capability.canRenderRecordedOverlay
    );
    const item: Motion = {
      id: crypto.randomUUID(),
      start,
      end,
      ...(result ? { timeDomain: 'result' as const } : {}),
      enabled: true,
      shape,
      size,
      color,
      outline,
      shadow,
      easing: 'smooth',
      inherit: { appearance: true },
      points: [
        { id: crypto.randomUUID(), at: 0, x: 0.3, y: 0.5 },
        { id: crypto.randomUUID(), at: 1, x: 0.7, y: 0.5 },
      ],
    };
    save({ cursorEnabled: true, cursorMotions: [...motions, item] });
    pick(item.id);
  }
  return (
    <fieldset
      disabled={locked}
      data-ui="video-editor.source-cursor"
      className="min-w-0 sniptale-parameter-stack space-y-2"
    >
      <ToggleField
        label={translate('gallery.videoReview.cursorMotionEnabled')}
        value={current.cursorEnabled}
        onChange={(cursorEnabled) => save({ cursorEnabled })}
      />
      <CursorAppearanceFields
        capability={capability}
        value={current.cursorAppearance}
        disabled={locked}
        onChange={(cursorAppearance) => save({ cursorAppearance })}
      />
      <InspectorActionButton
        disabled={
          locked || !!active || now < clip.startTime || end <= start || motions.length >= 512
        }
        onClick={add}
      >
        {translate('gallery.videoReview.cursorMotionAdd')}
      </InspectorActionButton>
      {motion && (
        <>
          <SelectField
            label={translate('gallery.videoReview.cursorMotionPathTitle')}
            value={motion.id}
            options={motions.map((item) => ({
              value: item.id,
              label: `${Number(item.start.toFixed(3))}–${Number(item.end.toFixed(3))}`,
            }))}
            onChange={pick}
          />
          <MotionFields
            key={motion.id}
            motion={motion}
            locked={locked}
            recorded={capability.canRenderRecordedOverlay}
            time={timeOf(motion)}
            update={(next) =>
              save({ cursorMotions: motions.map((item) => (item === motion ? next : item)) })
            }
          />
          <InspectorActionButton
            disabled={locked}
            onClick={() => save({ cursorMotions: motions.filter((item) => item !== motion) })}
          >
            {translate('common.actions.delete')}
          </InspectorActionButton>
        </>
      )}
    </fieldset>
  );
}

function MotionFields({
  motion,
  locked,
  recorded,
  time,
  update,
}: {
  motion: Motion;
  locked: boolean;
  recorded: boolean;
  time: number;
  update: (next: Motion) => void;
}) {
  const [selected, select] = useState<string>();
  const points = motion.points;
  const point = points.find((p) => p.id === selected) ?? points[0]!;
  const index = points.indexOf(point);
  const clock = motion.phaseClock ?? motion;
  const at = (time - clock.start) / (clock.end - clock.start);
  const sample = evaluateCursorMotion([motion], time, time);
  const change = (patch: Partial<typeof point>) =>
    update({ ...motion, points: points.map((p) => (p === point ? { ...p, ...patch } : p)) });
  const inherit = (family: 'path' | 'appearance', enabled: boolean) => {
    const { inherit: current, ...rest } = motion;
    const flags = { ...current };
    if (enabled) flags[family] = true;
    else delete flags[family];
    update(Object.keys(flags).length ? { ...rest, inherit: flags } : rest);
  };
  return (
    <>
      <ToggleField
        label={translate('videoEditor.sidebar.sourceStyleEnabled')}
        value={motion.enabled}
        onChange={(enabled) => update({ ...motion, enabled })}
      />
      <SegmentedRow
        columns={2}
        ariaLabel={translate('gallery.videoReview.styleFamilyMode')}
        value={motion.inherit?.appearance ? 'inherit' : 'custom'}
        options={[
          {
            value: 'inherit',
            label: translate('gallery.videoReview.styleModeTrackDefault'),
            disabled: locked,
          },
          {
            value: 'custom',
            label: translate('gallery.videoReview.styleModeCustom'),
            disabled: locked,
          },
        ]}
        onChange={(mode) => inherit('appearance', mode === 'inherit')}
      />
      {!motion.inherit?.appearance && (
        <CursorStyleFields
          value={motion}
          disabled={locked}
          onChange={(patch) => update({ ...motion, ...patch })}
        />
      )}
      {(recorded || motion.inherit?.path) && (
        <SegmentedRow
          columns={2}
          ariaLabel={translate('gallery.videoReview.cursorMotionPathMode')}
          value={motion.inherit?.path ? 'recorded' : 'manual'}
          options={[
            {
              value: 'recorded',
              label: translate('gallery.videoReview.cursorPathRecorded'),
              disabled: locked || !recorded,
            },
            {
              value: 'manual',
              label: translate('gallery.videoReview.cursorPathManual'),
              disabled: locked,
            },
          ]}
          onChange={(mode) => inherit('path', mode === 'recorded')}
        />
      )}
      {!motion.inherit?.path && (
        <>
          <SelectField
            label={translate('gallery.videoReview.cursorMotionPoints')}
            value={point.id}
            options={points.map((item, i) => ({
              value: item.id,
              label: translate('gallery.videoReview.cursorMotionPoint').replace(
                '{number}',
                String(i + 1)
              ),
            }))}
            onChange={select}
          />
          {(['x', 'y'] as const).map((field) => (
            <NumericRow
              key={field}
              label={translate(
                field === 'x'
                  ? 'gallery.videoReview.cursorMotionPointX'
                  : 'gallery.videoReview.cursorMotionPointY'
              )}
              min={0}
              max={100}
              value={point[field] * 100}
              unit="%"
              disabled={locked}
              step={1}
              precision={2}
              onPreviewValue={() => undefined}
              onCommitValue={(value) => change({ [field]: value / 100 })}
            />
          ))}
          {index < points.length - 1 && (
            <SegmentedRow
              columns={3}
              layout="stacked"
              ariaLabel={translate('gallery.videoReview.focusCurveType')}
              value={point.easing ?? motion.easing}
              options={[
                {
                  value: 'linear' as const,
                  label: translate('gallery.videoReview.cursorMotionLinear'),
                  disabled: locked,
                },
                {
                  value: 'smooth' as const,
                  label: translate('gallery.videoReview.cursorMotionSmooth'),
                  disabled: locked,
                },
                {
                  value: 'hold' as const,
                  label: translate('gallery.videoReview.focusKeyHold'),
                  disabled: locked,
                },
              ]}
              onChange={(easing) => change({ easing })}
            />
          )}
          <InspectorActionButton
            disabled={
              locked ||
              !sample ||
              points.length >= 256 ||
              points.some((item) => Math.abs(item.at - at) < 1e-6)
            }
            onClick={() => {
              if (!sample) return;
              const item = { id: crypto.randomUUID(), at, x: sample.x, y: sample.y };
              update({ ...motion, points: [...points, item].sort((a, b) => a.at - b.at) });
              select(item.id);
            }}
          >
            {translate('gallery.videoReview.cursorMotionAddPoint')}
          </InspectorActionButton>
          {index > 0 && index < points.length - 1 && (
            <InspectorActionButton
              disabled={locked}
              onClick={() => update({ ...motion, points: points.filter((item) => item !== point) })}
            >
              {translate('gallery.videoReview.cursorMotionDeletePoint')}
            </InspectorActionButton>
          )}
        </>
      )}
    </>
  );
}
