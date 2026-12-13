import { OptionButtonsField } from '../shared/option-buttons';
import { DraftNumericRow } from '../../../../../ui/compact-inspector-controls/numeric-preview';
import { motionTransitionSettings } from '../../../../../features/video/project/motion/timing';
import { InspectCameraFollowSettings } from '../inspection/cursor-path';
import { resolveCameraFollowPolicy } from '../../../../../features/video/project/camera/cursor-policy';
import { resolveProjectCursorFocusPath } from '../../../../../features/video/project/cursor-focus-path/projection';
import { InspectorDetails } from '../shared/details';
import { getMotionBindingCandidates } from '../../../../../features/video/project/motion/source-binding';
import { SelectInput } from '../shared/controls';
import { translate } from '../../../../../platform/i18n';
import { VideoMotionFocusMode } from '../../../../../features/video/project/types';
import type { VideoProjectMotionRegion } from '../../../../../features/video/project/types';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { ManualAreaFields } from './area';
import { MotionFramingPreview } from './framing-preview';
import {
  MotionBlurField,
  MotionBlurControls,
  MotionTransitionTypeField,
  MotionFocusModeField,
  MotionOverlayZoomField,
  MotionTargetActionField,
} from './fields';
import { ManualFocusFields } from './focus';
import { DetailItem, DetailList } from '../shared/panel';

export function MotionCameraFields(props: {
  keyId?: string | undefined;
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  const keys = props.motionRegion.keys;
  const picked = keys?.find((key) => key.id === props.keyId);
  const zoom = picked?.family === 'zoom' ? picked : undefined;
  const update = (transform: number | { centerX: number } | { centerY: number }) => {
    if (zoom)
      props.panel.onUpdateMotionRegion(props.motionRegion.id, {
        keyEdit: {
          kind: 'zoom',
          id: zoom.id,
          transform: typeof transform === 'number' ? { scale: transform } : transform,
        },
      });
  };
  return (
    <div className="sniptale-parameter-stack grid grid-cols-1 gap-3">
      <MotionFocusModeField motionRegion={props.motionRegion} panel={props.panel} />
      {props.motionRegion.sourceBinding ? (
        <OptionButtonsField<'scene' | 'window'>
          label={translate('videoEditor.sidebar.motionCoverage')}
          value={
            props.motionRegion.sourceBinding.coordinateSpace === 'source-window'
              ? 'window'
              : 'scene'
          }
          options={[
            { value: 'scene', label: translate('videoEditor.sidebar.spotlightCoverageScene') },
            { value: 'window', label: translate('videoEditor.sidebar.spotlightCoverageWindow') },
          ]}
          onChange={(cameraTarget) =>
            props.panel.onUpdateMotionRegion(props.motionRegion.id, { cameraTarget })
          }
        />
      ) : null}
      {props.motionRegion.focusMode === VideoMotionFocusMode.MANUAL ||
      props.motionRegion.focusMode === VideoMotionFocusMode.MANUAL_AREA ||
      props.motionRegion.focusMode === VideoMotionFocusMode.CURSOR ? (
        <MotionFramingPreview {...props} />
      ) : null}
      <MotionScaleFields
        motionRegion={props.motionRegion}
        panel={props.panel}
        {...(zoom ? { picked: { id: zoom.id, scale: zoom.transform.scale, update } } : {})}
      />
      {zoom && props.motionRegion.focusMode === 'MANUAL' ? (
        <>
          <DraftNumericRow
            label={translate('videoEditor.sidebar.motionFocusXLabel')}
            rangePresentation="field"
            min={0}
            max={100}
            step={1}
            precision={2}
            unit="%"
            value={zoom.transform.centerX * 100}
            onChange={(value) => update({ centerX: value / 100 })}
          />
          <DraftNumericRow
            label={translate('videoEditor.sidebar.motionFocusYLabel')}
            rangePresentation="field"
            min={0}
            max={100}
            step={1}
            precision={2}
            unit="%"
            value={zoom.transform.centerY * 100}
            onChange={(value) => update({ centerY: value / 100 })}
          />
        </>
      ) : null}
      {zoom && zoom !== keys?.at(-1) && zoom.transition !== 'hold' ? (
        <MotionBlurControls
          setting={zoom.motionBlur ?? { enabled: false, strength: 0.5 }}
          phase="key"
          edit={(patch) =>
            props.panel.onUpdateMotionRegion(props.motionRegion.id, {
              keyEdit: { kind: 'blur', id: zoom.id, patch },
            })
          }
        />
      ) : null}
      {props.motionRegion.focusMode === VideoMotionFocusMode.CURSOR ? (
        <>
          <InspectorDetails
            preferenceId="motion:camera-follow-policy"
            label={translate('videoEditor.sidebar.inspectorMoreDetails')}
          >
            <InspectCameraFollowSettings
              key={props.motionRegion.id}
              settings={
                resolveCameraFollowPolicy({
                  legacySensitivity: resolveProjectCursorFocusPath(props.panel.project).sensitivity,
                  ...(props.panel.project.cameraFollowDefaults
                    ? { defaults: props.panel.project.cameraFollowDefaults }
                    : {}),
                  ...(props.motionRegion.cameraFollow
                    ? { override: props.motionRegion.cameraFollow }
                    : {}),
                }).settings
              }
              legacySensitivity={resolveProjectCursorFocusPath(props.panel.project).sensitivity}
              inherited={!props.motionRegion.cameraFollow}
              onChange={(cameraFollow) =>
                props.panel.onUpdateMotionRegion(props.motionRegion.id, {
                  cameraFollow: cameraFollow ?? null,
                })
              }
            />
          </InspectorDetails>
        </>
      ) : null}
      {!zoom ? (
        <MotionPlacementFields motionRegion={props.motionRegion} panel={props.panel} />
      ) : null}
    </div>
  );
}

export function MotionTimingFields(props: {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  return (
    <div className="sniptale-parameter-stack grid grid-cols-1 gap-3">
      {props.motionRegion.borderTarget === 'window' ||
      props.motionRegion.spotlightTarget === 'window' ||
      props.motionRegion.spotlightTarget === 'scene' ||
      props.motionRegion.spotlightTarget === 'source-scene' ? null : (
        <MotionBindingField {...props} />
      )}
      <MotionDurationField
        duration={props.motionRegion.duration}
        motionRegionId={props.motionRegion.id}
        panel={props.panel}
      />
    </div>
  );
}

function MotionBindingField({
  motionRegion,
  panel,
}: {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  const candidates = getMotionBindingCandidates(panel.project, motionRegion);
  const current = panel.project.clips.find(
    (clip) => clip.id === motionRegion.sourceBinding?.clipId
  );
  const clips =
    current && !candidates.some((clip) => clip.id === current.id)
      ? [current, ...candidates]
      : candidates;
  return (
    <SelectInput
      label={translate('videoEditor.sidebar.framingBinding')}
      value={motionRegion.sourceBinding?.clipId ?? ''}
      disabled={motionRegion.duration <= 0}
      onChange={(value) =>
        panel.onUpdateMotionRegion(motionRegion.id, { sourceClipId: value || null })
      }
      options={[
        { value: '', label: translate('videoEditor.sidebar.framingBindingScene') },
        ...clips.map((clip) => ({
          value: clip.id,
          label: `${clip.name} · ${clip.startTime.toFixed(2)} s`,
        })),
      ]}
    />
  );
}

export function MotionBehaviorFields(props: {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  return (
    <div className="sniptale-parameter-stack grid grid-cols-1 gap-3">
      <MotionZoomFields motionRegion={props.motionRegion} panel={props.panel} />
      {props.motionRegion.sourceBinding?.coordinateSpace === 'source-window' ? null : (
        <InspectorDetails
          preferenceId="content:videoEditor.sidebar.inspectorMoreDetails"
          label={translate('videoEditor.sidebar.inspectorMoreDetails')}
        >
          <MotionOverlayZoomField
            motionRegionId={props.motionRegion.id}
            panel={props.panel}
            value={props.motionRegion.overlayZoomMode}
          />
        </InspectorDetails>
      )}
    </div>
  );
}

function MotionScaleFields(props: {
  picked?: { id: string; scale: number; update(scale: number): void };
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  if (props.motionRegion.focusMode === VideoMotionFocusMode.MANUAL_AREA) {
    return null;
  }

  return (
    <DraftNumericRow
      key={props.picked?.id ?? props.motionRegion.id}
      label={translate('videoEditor.sidebar.motionScaleLabel')}
      rangePresentation="field"
      value={Math.round((props.picked?.scale ?? props.motionRegion.scale) * 100)}
      min={props.picked ? 100 : 10}
      max={400}
      step={5}
      precision={0}
      unit="%"
      onChange={(value) =>
        props.picked
          ? props.picked.update(value / 100)
          : props.panel.onUpdateMotionRegion(props.motionRegion.id, { scale: value / 100 })
      }
    />
  );
}

function MotionDurationField(props: {
  duration: number;
  motionRegionId: string;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  return (
    <DraftNumericRow
      key={props.motionRegionId}
      label={translate('videoEditor.sidebar.motionDurationLabel')}
      value={props.duration}
      min={0.1}
      max={5}
      step={0.05}
      onChange={(value) =>
        props.panel.onUpdateMotionRegion(props.motionRegionId, { duration: value })
      }
      precision={2}
      unit="s"
    />
  );
}

function MotionZoomFields(props: {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  return (
    <div className="sniptale-parameter-stack space-y-1">
      {(['enter', 'exit'] as const).map((phase) => {
        const changeDuration = (duration: number) =>
          props.panel.onUpdateMotionRegion(props.motionRegion.id, {
            motionTransitionPhase: { phase, duration },
          });
        const setting = motionTransitionSettings(props.motionRegion, phase);
        const other = motionTransitionSettings(
          props.motionRegion,
          phase === 'enter' ? 'exit' : 'enter'
        );
        const duration =
          props.motionRegion.sourceBinding?.animation.duration ??
          props.motionRegion.animation?.duration ??
          props.motionRegion.duration;
        return (
          <InspectorDetails
            key={phase}
            preferenceId={`motion:transition:${phase}`}
            initiallyOpen
            label={translate(
              phase === 'enter'
                ? 'gallery.videoReview.zoomTransitionIn'
                : 'gallery.videoReview.zoomTransitionOut'
            )}
          >
            <fieldset
              aria-label={translate(
                phase === 'enter'
                  ? 'gallery.videoReview.zoomTransitionIn'
                  : 'gallery.videoReview.zoomTransitionOut'
              )}
              className="min-w-0 sniptale-parameter-stack"
              data-ui="video-editor.motion.transition"
              data-phase={phase}
            >
              <MotionBlurField {...props} phase={phase} />
              <MotionTransitionTypeField {...props} phase={phase} />
              <DraftNumericRow
                key={props.motionRegion.id}
                label={translate('gallery.videoReview.zoomTransitionDuration')}
                value={setting.duration}
                min={0}
                max={Math.min(60, Math.max(0, duration - other.duration))}
                precision={2}
                step={0.01}
                unit="s"
                scrubMax={Math.min(5, Math.max(0, duration - other.duration))}
                disabled={setting.type === 'none'}
                onChange={changeDuration}
              />
            </fieldset>
          </InspectorDetails>
        );
      })}
    </div>
  );
}

function MotionPlacementFields(props: {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
}) {
  switch (props.motionRegion.focusMode) {
    case VideoMotionFocusMode.MANUAL:
      return <ManualFocusFields motionRegionId={props.motionRegion.id} panel={props.panel} />;
    case VideoMotionFocusMode.MANUAL_AREA:
      return <ManualAreaFields motionRegionId={props.motionRegion.id} panel={props.panel} />;
    case VideoMotionFocusMode.ACTION:
      return (
        <MotionTargetActionField
          motionRegionId={props.motionRegion.id}
          panel={props.panel}
          value={props.motionRegion.targetAction}
        />
      );
    case VideoMotionFocusMode.CURSOR:
      return null;
  }
}

export function MotionOverview(props: { motionRegion: VideoProjectMotionRegion }) {
  return (
    <div className="sniptale-parameter-stack space-y-3">
      <DetailList>
        <DetailItem
          label={translate(
            props.motionRegion.border || props.motionRegion.spotlight
              ? 'gallery.videoReview.focusType'
              : 'videoEditor.sidebar.motionFocusLabel'
          )}
          value={
            props.motionRegion.border
              ? translate('gallery.videoReview.focusBorder')
              : props.motionRegion.spotlight?.effect === 'magnify'
                ? translate('gallery.videoReview.focusLens')
                : props.motionRegion.spotlight
                  ? translate('gallery.videoReview.focusSpotlight')
                  : getMotionFocusModeLabel(props.motionRegion.focusMode)
          }
        />
        <DetailItem
          label={translate('videoEditor.sidebar.actionTimePrefix')}
          value={`${props.motionRegion.startTime.toFixed(2)} s`}
        />
      </DetailList>
    </div>
  );
}

function getMotionFocusModeLabel(value: VideoMotionFocusMode): string {
  switch (value) {
    case VideoMotionFocusMode.MANUAL:
      return translate('videoEditor.sidebar.motionFocusManual');
    case VideoMotionFocusMode.MANUAL_AREA:
      return translate('videoEditor.sidebar.motionFocusManualArea');
    case VideoMotionFocusMode.CURSOR:
      return translate('videoEditor.sidebar.motionFocusCursor');
    case VideoMotionFocusMode.ACTION:
      return translate('videoEditor.sidebar.motionFocusAction');
  }
}
