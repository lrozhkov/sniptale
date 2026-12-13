import { motionTransitionSettings } from '../../../../../features/video/project/motion/timing';
import type {
  CameraTransitionPhase,
  CameraTransitionType,
} from '../../../../../features/video/project/motion/transitions';
import {
  motionBlurPhaseSetting,
  type MotionBlurPhase,
} from '../../../../../features/video/project/motion/blur';
import { ToggleField } from '../../../../../ui/compact-inspector-controls';
import { translate } from '../../../../../platform/i18n';
import {
  VideoMotionFocusMode,
  VideoMotionOverlayZoomMode,
} from '../../../../../features/video/project/types';
import { resolveVideoProjectActionOccurrences } from '../../../../../features/video/project/action-occurrences';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { getMotionOverlayZoomModeOptions } from '../effect-controls/options';
import { OptionButtonsField } from '../shared/option-buttons';
import { SelectInput } from '../shared/controls';
import { SliderField } from '../shared/sliders';
import { getAreaCenter, getDefaultFocusArea } from './utils';
import { CameraFollowTargetControls } from '../../../../../ui/camera-composition-controls';
import { DEFAULT_CURSOR_COMPOSITION } from '../../../../../features/video/project/motion/spatial';
import { useMotionRegionCursorAvailability } from '../../../../runtime/cursor-availability';

function handleMotionFocusModeChange(
  panel: WorkspaceSidebarSelectionPanelProps,
  motionRegion: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedMotionRegion']>,
  value: VideoMotionFocusMode
) {
  panel.onClearPlacementMode();
  if (value === VideoMotionFocusMode.MANUAL_AREA) {
    panel.onUpdateMotionRegion(motionRegion.id, {
      focusArea: motionRegion.focusArea ?? getDefaultFocusArea(panel),
      focusMode: value,
    });
    return;
  }

  panel.onUpdateMotionRegion(motionRegion.id, {
    focusMode: value,
    ...(value === VideoMotionFocusMode.CURSOR && !motionRegion.cursorComposition
      ? { spatialEdit: { kind: 'cursor-composition' as const, ...DEFAULT_CURSOR_COMPOSITION } }
      : {}),
    focusPoint:
      value === VideoMotionFocusMode.MANUAL && motionRegion.focusArea
        ? getAreaCenter(motionRegion.focusArea)
        : motionRegion.focusPoint,
  });
}

export function MotionFocusModeField(props: {
  motionRegion: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedMotionRegion']>;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  const { motionRegion, panel } = props;
  const cursor = useMotionRegionCursorAvailability(panel.project, motionRegion);
  const following = motionRegion.focusMode === VideoMotionFocusMode.CURSOR;
  return (
    <div className="sniptale-parameter-stack">
      <CameraFollowTargetControls
        following={following}
        cursorAvailable={cursor.available}
        cursorPending={cursor.pending}
        onChange={(follow) =>
          handleMotionFocusModeChange(
            panel,
            motionRegion,
            follow ? VideoMotionFocusMode.CURSOR : VideoMotionFocusMode.MANUAL
          )
        }
      />
      {!following && !motionRegion.keys ? (
        <OptionButtonsField
          label={translate('editor.scene.cameraManualPlacement')}
          value={props.motionRegion.focusMode}
          onChange={(value) => handleMotionFocusModeChange(props.panel, props.motionRegion, value)}
          options={[
            {
              value: VideoMotionFocusMode.MANUAL,
              label: translate('videoEditor.sidebar.motionFocusManual'),
            },
            {
              value: VideoMotionFocusMode.MANUAL_AREA,
              label: translate('videoEditor.sidebar.motionFocusManualArea'),
            },
            {
              value: VideoMotionFocusMode.ACTION,
              label: translate('videoEditor.sidebar.motionFocusAction'),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

export function MotionTransitionTypeField(props: {
  motionRegion: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedMotionRegion']>;
  phase: CameraTransitionPhase;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  const setting = motionTransitionSettings(props.motionRegion, props.phase);
  const labels = {
    none: 'gallery.videoReview.transitionNone',
    linear: 'gallery.videoReview.transitionLinear',
    'ease-in-out': 'gallery.videoReview.transitionSmooth',
    'ease-out': 'videoEditor.sidebar.temporalEasingEaseOut',
    instant: 'videoEditor.sidebar.temporalEasingInstant',
  } as const;
  return (
    <OptionButtonsField<CameraTransitionType>
      label={translate('gallery.videoReview.zoomTransitionType')}
      value={setting.type}
      options={(['none', 'linear', 'ease-in-out', 'ease-out', 'instant'] as const).map((type) => ({
        value: type,
        label: translate(labels[type]),
      }))}
      onChange={(type) =>
        props.panel.onUpdateMotionRegion(props.motionRegion.id, {
          motionTransitionPhase: { phase: props.phase, type },
        })
      }
    />
  );
}

export function MotionBlurField(props: {
  motionRegion: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedMotionRegion']>;
  phase: MotionBlurPhase;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  const setting = motionBlurPhaseSetting(
    props.motionRegion.motionBlur,
    props.phase,
    props.motionRegion.motionBlurAmount ?? 0
  );
  const edit = (patch: { enabled?: boolean; strength?: number }) =>
    props.panel.onUpdateMotionRegion(props.motionRegion.id, {
      motionBlurPhase: { phase: props.phase, ...patch },
    });
  return <MotionBlurControls setting={setting} edit={edit} phase={props.phase} />;
}

export function MotionBlurControls({
  setting,
  phase,
  edit,
}: {
  setting: { enabled: boolean; strength: number };
  phase: MotionBlurPhase | 'key';
  edit: (patch: { enabled?: boolean; strength?: number }) => void;
}) {
  return (
    <div
      className="sniptale-parameter-stack space-y-1"
      data-ui="video-editor.motion.blur"
      data-phase={phase}
    >
      <ToggleField
        label={translate('gallery.videoReview.motionBlur')}
        value={setting.enabled}
        onChange={(enabled) => edit({ enabled })}
      />
      {setting.enabled ? (
        <SliderField
          label={translate('gallery.videoReview.motionBlurStrength')}
          rangePresentation="field"
          value={setting.strength * 100}
          min={0}
          max={100}
          step={0.01}
          scrubStep={1}
          onChange={(strength) => edit({ strength: strength / 100 })}
          formatValue={(value) => `${value}%`}
        />
      ) : null}
    </div>
  );
}

export function MotionOverlayZoomField(props: {
  motionRegionId: string;
  panel: WorkspaceSidebarSelectionPanelProps;
  value: VideoMotionOverlayZoomMode | undefined;
}) {
  return (
    <OptionButtonsField
      label={translate('videoEditor.sidebar.motionOverlayZoomLabel')}
      value={props.value ?? VideoMotionOverlayZoomMode.LOCK_OVERLAYS}
      onChange={(value) =>
        props.panel.onUpdateMotionRegion(props.motionRegionId, { overlayZoomMode: value })
      }
      options={getMotionOverlayZoomModeOptions()}
    />
  );
}

export function MotionTargetActionField(props: {
  motionRegionId: string;
  panel: WorkspaceSidebarSelectionPanelProps;
  value: import('../../../../../features/video/project/types').VideoProjectMotionRegion['targetAction'];
}) {
  const actionEvents = resolveVideoProjectActionOccurrences(props.panel.project).filter((item) => {
    const clip = props.panel.project.clips.find((clip) => clip.id === item.clipId);
    return (
      (item.event.presentation?.point ?? item.event.point) !== null &&
      props.panel.project.tracks.find((track) => track.id === clip?.trackId)?.role !== 'CAMERA'
    );
  });

  return (
    <SelectInput
      label={translate('videoEditor.sidebar.motionTargetActionLabel')}
      value={props.value ? JSON.stringify([props.value.eventId, props.value.clipId]) : ''}
      onChange={(value) => {
        const item = actionEvents.find(
          (item) => JSON.stringify([item.eventId, item.clipId]) === value
        );
        props.panel.onUpdateMotionRegion(props.motionRegionId, {
          targetAction: item ? { eventId: item.eventId, clipId: item.clipId } : null,
        });
      }}
      options={[
        {
          value: '',
          label: translate('videoEditor.sidebar.motionTargetActionNone'),
        },
        ...actionEvents.map((event) => ({
          value: JSON.stringify([event.eventId, event.clipId]),
          label: `${event.event.label} · ${event.time.toFixed(2)} s`,
        })),
      ]}
    />
  );
}
