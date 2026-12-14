import { useInspectorGroupFocusIntent } from '../grouped-inspector/focus';
import { useLayoutEffect, useState } from 'react';
import { MotionKeys } from '../motion/keys';
import {
  canEditMotionParts,
  linkedMotionParts,
  supportsMotionKeys,
} from '../../../../project/operations/motion-keys';
import { MotionFramingPreview } from '../motion/framing-preview';
import { Crosshair } from 'lucide-react';
import { OptionButtonsField } from '../shared/option-buttons';
import { isCameraMotionRegion } from '../../../../../features/video/project/motion/normalization';
import { MotionFocusFields, MotionFocusAnimationFields } from '../motion/appearance';
import {
  MotionSpatialMotionFields,
  MotionCursorCompositionFields,
  MotionPerspectiveFields,
  MotionDepthFields,
  MotionSpatialReferenceFields,
} from '../motion/spatial';
import { MotionBlurField } from '../motion/fields';
import { translate } from '../../../../../platform/i18n';
import { InspectorActionButton } from '../shared/actions';
import { getVideoProjectUtilityLanes } from '../../../../../features/video/project/utility-lanes';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { InspectorGroupedPanel } from '../grouped-inspector';
import { SelectionEmptyState } from './helpers';
import {
  MotionBehaviorFields,
  MotionCameraFields,
  MotionOverview,
  MotionTimingFields,
} from '../motion/content';
import { PANEL_SECTION_CLASS_NAME } from '../shared/panel';
import { VideoEditorSelectionKind } from '../../../../contracts/selection';
import {
  resolveActiveSpatialMotionRegions,
  resolveMotionConnectionSource,
} from '../../../../../features/video/project/motion';
import { getTemporalEasingOptions } from '../effect-controls/options';

export function InspectMotionConnectionPanel(props: WorkspaceSidebarSelectionPanelProps) {
  const selection = props.selection;
  const destination =
    selection.kind === VideoEditorSelectionKind.MOTION_CONNECTION
      ? props.project.motionRegions?.find((region) => region.id === selection.motionRegionId)
      : null;
  if (
    !destination?.incomingConnection ||
    !resolveMotionConnectionSource(props.project, destination)
  )
    return <SelectionEmptyState />;
  const source = resolveMotionConnectionSource(props.project, destination)!;
  const connection = destination.incomingConnection;
  const locked = getVideoProjectUtilityLanes(props.project).camera.locked;
  return (
    <section className={PANEL_SECTION_CLASS_NAME}>
      <MotionInspectorFieldset locked={locked}>
        <OptionButtonsField
          label={translate('videoEditor.sidebar.motionEasingLabel')}
          value={connection.easing}
          options={getTemporalEasingOptions()}
          onChange={(easing) =>
            props.onUpdateMotionRegion(destination.id, {
              incomingConnection: { ...connection, easing },
            })
          }
        />
        {isCameraMotionRegion(source) ? (
          <MotionBlurField motionRegion={source} phase="link" panel={props} />
        ) : null}
        <InspectorActionButton
          compact
          tone="danger"
          separated
          onClick={() => props.onUpdateMotionRegion(destination.id, { incomingConnection: null })}
        >
          {translate(
            source.spotlight
              ? 'videoEditor.sidebar.disconnectSpotlight'
              : 'videoEditor.timeline.disconnectFraming'
          )}
        </InspectorActionButton>
      </MotionInspectorFieldset>
    </section>
  );
}

export function InspectMotionPanel(props: WorkspaceSidebarSelectionPanelProps) {
  const [picked, setPicked] = useState<{ regionId: string; keyId: string } | null>(null);
  const motionRegion = props.selectedMotionRegion;
  const intent = useInspectorGroupFocusIntent();
  useLayoutEffect(() => {
    if (intent?.groupId === 'zoom' && motionRegion?.keys?.some((key) => key.id === intent.token))
      setPicked({ regionId: motionRegion.id, keyId: intent.token });
  }, [intent, motionRegion]);
  if (!motionRegion) {
    return <SelectionEmptyState />;
  }
  const accepted = props.typingProject ?? props.project;
  const isLocked = !canEditMotionParts(accepted, linkedMotionParts(accepted, motionRegion));
  const keys = motionRegion.keys ?? [];
  const keyId =
    keys.find((key) => picked?.regionId === motionRegion.id && key.id === picked.keyId)?.id ??
    keys[0]?.id;
  const manualCamera =
    motionRegion.effect === '3d' &&
    (!motionRegion.cursorComposition || motionRegion.cursorComposition.mode === 'off');

  return (
    <section className={PANEL_SECTION_CLASS_NAME}>
      {supportsMotionKeys(motionRegion) ? (
        <MotionKeys
          key={motionRegion.id}
          project={accepted}
          region={motionRegion}
          currentTime={props.currentTime ?? motionRegion.startTime}
          selectedId={keyId}
          onSelect={(keyId) => setPicked({ regionId: motionRegion.id, keyId })}
          onEdit={(keyEdit) => props.onUpdateMotionRegion(motionRegion.id, { keyEdit })}
        />
      ) : null}
      <InspectorGroupedPanel
        groups={[
          {
            id: 'info',
            semantic: 'info' as const,
            label: translate('videoEditor.sidebar.inspectorGroupInfo'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <MotionOverview motionRegion={motionRegion} />
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'zoom',
            semantic: isCameraMotionRegion(motionRegion)
              ? ('framing' as const)
              : ('appearance' as const),
            label: translate(
              !isCameraMotionRegion(motionRegion)
                ? 'videoEditor.sidebar.inspectorGroupAppearance'
                : 'videoEditor.sidebar.inspectorGroupFraming'
            ),
            defaultActive: true,
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <div className="sniptale-parameter-stack">
                  {motionRegion.effect === '3d' &&
                  !resolveActiveSpatialMotionRegions(props.project).some(
                    (r) => r.id === motionRegion.id
                  ) ? (
                    <p
                      role="status"
                      className="text-xs text-[var(--sniptale-color-text-secondary)]"
                    >
                      {translate('gallery.videoReview.focus3dConflict')}
                    </p>
                  ) : null}
                  {motionRegion.effect === '3d' ? (
                    <>
                      <MotionFramingPreview
                        keyId={keyId}
                        motionRegion={motionRegion}
                        panel={props}
                      />
                      {!motionRegion.perspective?.camera ? (
                        <MotionCursorCompositionFields motionRegion={motionRegion} panel={props} />
                      ) : null}
                      {manualCamera && !keys.length ? (
                        <MotionSpatialMotionFields motionRegion={motionRegion} panel={props} />
                      ) : null}
                    </>
                  ) : !isCameraMotionRegion(motionRegion) ? (
                    <MotionFocusFields keyId={keyId} motionRegion={motionRegion} panel={props} />
                  ) : (
                    <MotionCameraFields keyId={keyId} motionRegion={motionRegion} panel={props} />
                  )}
                </div>
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'perspective',
            visible: manualCamera,
            semantic: 'perspective' as const,
            label: translate('gallery.videoReview.perspective'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <MotionPerspectiveFields keyId={keyId} motionRegion={motionRegion} panel={props} />
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'depth',
            visible: manualCamera && !motionRegion.perspective?.camera,
            semantic: 'depth' as const,
            label: translate('gallery.videoReview.depthOfField'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <MotionDepthFields keyId={keyId} motionRegion={motionRegion} panel={props} />
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'spatial-reference',
            icon: Crosshair,
            visible:
              manualCamera && motionRegion.sourceBinding?.coordinateSpace !== 'source-window',
            semantic: 'framing' as const,
            label: translate('videoEditor.sidebar.inspectorGroupSpatialReference'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <MotionSpatialReferenceFields motionRegion={motionRegion} panel={props} />
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'timing',
            semantic: 'timing' as const,
            label: translate('videoEditor.sidebar.inspectorGroupTiming'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                <MotionTimingFields motionRegion={motionRegion} panel={props} />
              </MotionInspectorFieldset>
            ),
          },
          {
            id: 'behavior',
            semantic: 'animation' as const,
            label: translate('videoEditor.sidebar.inspectorGroupAnimation'),
            content: (
              <MotionInspectorFieldset locked={isLocked}>
                {motionRegion.effect !== '3d' && !isCameraMotionRegion(motionRegion) ? (
                  <MotionFocusAnimationFields motionRegion={motionRegion} panel={props} />
                ) : (
                  <MotionBehaviorFields motionRegion={motionRegion} panel={props} />
                )}
              </MotionInspectorFieldset>
            ),
          },
        ]}
      />
      <InspectorActionButton
        compact
        disabled={isLocked}
        tone="danger"
        separated
        onClick={() => props.onDeleteMotionRegion(motionRegion.id)}
      >
        {translate('common.actions.delete')}
      </InspectorActionButton>
    </section>
  );
}

function MotionInspectorFieldset(props: React.PropsWithChildren<{ locked: boolean }>) {
  return (
    <fieldset
      className="m-0 min-w-0 border-0 p-0 disabled:cursor-not-allowed disabled:opacity-60"
      data-video-editor-motion-controls="true"
      disabled={props.locked}
    >
      {props.children}
    </fieldset>
  );
}
