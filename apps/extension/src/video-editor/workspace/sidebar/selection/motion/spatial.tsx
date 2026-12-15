import {
  SpatialMotionFields,
  SpatialNumericField,
  depthLabels,
  perspectiveLabels,
} from '../../../../../ui/focus-appearance/spatial';
import { CameraFields } from '../../../../../ui/focus-appearance/camera-fields';
import { useEffect } from 'react';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
  type MotionSpatialEdit,
} from '../../../../../features/video/project/motion/spatial';
import type { VideoProjectMotionRegion } from '../../../../../features/video/project/types';
import { translate } from '../../../../../platform/i18n';
import { PreviewNumericRow } from '../../../../../ui/compact-inspector-controls/numeric-preview';
import { ToggleField } from '../../../../../ui/compact-inspector-controls';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { InspectorActionButton } from '../shared/actions';
import { OptionButtonsField } from '../shared/option-buttons';
import { CameraCompositionControls } from '../../../../../ui/camera-composition-controls';

type SpatialFieldProps = {
  motionRegion: VideoProjectMotionRegion;
  panel: WorkspaceSidebarSelectionPanelProps;
  keyId?: string | undefined;
};

/** Commands use accepted settings; only the presentation receives a gesture draft. */
function spatialTarget(region: VideoProjectMotionRegion, keyId?: string) {
  const key = keyId ? region.keys?.find((key) => key.id === keyId) : null;
  if (key?.family !== '3d') return region;
  const { depthOfField: _depth, ...rest } = region;
  return {
    ...rest,
    perspective: key.perspective,
    ...(key.depthOfField ? { depthOfField: key.depthOfField } : {}),
  };
}

function useMotionSpatialEditing({ motionRegion, panel, keyId }: SpatialFieldProps) {
  const project = panel.typingProject ?? panel.project;
  const preview = panel.onPreviewMotion;
  useEffect(() => () => preview?.(null), [preview, project, motionRegion.id, keyId]);
  return {
    accepted: spatialTarget(motionRegion, keyId),
    presented: spatialTarget(
      panel.project.motionRegions?.find((region) => region.id === motionRegion.id) ?? motionRegion,
      keyId
    ),
    preview: (edit: MotionSpatialEdit | null) =>
      preview?.(
        edit
          ? {
              project,
              regionId: motionRegion.id,
              kind: 'spatial',
              edit,
              ...(keyId ? { keyId } : {}),
            }
          : null
      ),
    commit: (edit: MotionSpatialEdit) => {
      preview?.(null);
      panel.onUpdateMotionRegion(
        motionRegion.id,
        keyId ? { keyEdit: { kind: 'value', id: keyId, edit } } : { spatialEdit: edit }
      );
    },
  };
}

/** Automatic settings use the same disposable preview and single history commit as manual poses. */
export function MotionCursorCompositionFields(props: SpatialFieldProps) {
  const editing = useMotionSpatialEditing(props);
  return (
    <CameraCompositionControls
      value={props.motionRegion.cursorComposition}
      previewValue={editing.presented.cursorComposition}
      onPreview={(value) =>
        editing.preview(value ? { kind: 'cursor-composition', ...value } : null)
      }
      onChange={(value) => editing.commit({ kind: 'cursor-composition', ...value })}
    />
  );
}

export function MotionPerspectiveFields(props: SpatialFieldProps) {
  const editing = useMotionSpatialEditing(props);
  const accepted = editing.accepted.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  const displayed = editing.presented.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  const angles = (
    <>
      <ToggleField
        label={translate('gallery.videoReview.spatialEnabled')}
        value={accepted.enabled}
        onChange={(enabled) => editing.commit({ kind: 'perspective', enabled })}
      />
      {(Object.keys(perspectiveLabels) as Array<keyof typeof perspectiveLabels>).map((key) => (
        <SpatialNumericField
          key={key}
          field={key}
          kind="perspective"
          value={accepted[key]}
          previewValue={displayed[key]}
          disabled={!accepted.enabled}
          onChange={(value) => editing.commit({ kind: 'perspective', [key]: value })}
          onPreview={(value) =>
            editing.preview(value === null ? null : { kind: 'perspective', [key]: value })
          }
        />
      ))}
    </>
  );
  const cameraFields =
    props.motionRegion.effect === '3d' ? (
      <CameraFields
        value={accepted}
        manualFocus={editing.accepted.depthOfField?.enabled}
        preview={displayed}
        keyed={!!props.motionRegion.keys?.length}
        onPreset={(preset) => {
          props.panel.onPreviewMotion?.(null);
          props.panel.onUpdateMotionRegion(props.motionRegion.id, {
            keyEdit: { kind: 'camera-preset', preset },
          });
        }}
        onChange={(pose) => editing.commit({ kind: 'perspective', ...pose })}
        onPreview={(pose) => editing.preview(pose ? { kind: 'perspective', ...pose } : null)}
      >
        {angles}
      </CameraFields>
    ) : null;
  return (
    <div className="sniptale-parameter-stack" data-ui="video-editor.motion.perspective">
      {cameraFields ?? angles}
      <InspectorActionButton
        onClick={() => editing.commit({ kind: 'perspective', ...DEFAULT_CAMERA_PERSPECTIVE })}
      >
        {translate('gallery.videoReview.spatialReset')}
      </InspectorActionButton>
    </div>
  );
}

export function MotionDepthFields(props: SpatialFieldProps) {
  const editing = useMotionSpatialEditing(props);
  const accepted = editing.accepted.depthOfField ?? DEFAULT_CAMERA_DEPTH;
  const displayed = editing.presented.depthOfField ?? DEFAULT_CAMERA_DEPTH;
  return (
    <div className="sniptale-parameter-stack" data-ui="video-editor.motion.depth">
      <ToggleField
        label={translate('gallery.videoReview.spatialEnabled')}
        value={accepted.enabled}
        onChange={(enabled) => editing.commit({ kind: 'depth', enabled })}
      />
      <OptionButtonsField
        label={translate('gallery.videoReview.depthMode')}
        value={accepted.mode}
        disabled={!accepted.enabled}
        options={[
          { value: 'depth', label: translate('gallery.videoReview.depthModeDepth') },
          { value: 'area', label: translate('gallery.videoReview.depthModeArea') },
        ]}
        onChange={(mode) => editing.commit({ kind: 'depth', mode })}
      />
      {(Object.keys(depthLabels) as Array<keyof typeof depthLabels>).map((key) => (
        <SpatialNumericField
          key={key}
          field={key}
          kind="depth"
          value={accepted[key]}
          previewValue={displayed[key]}
          disabled={!accepted.enabled}
          onChange={(value) => editing.commit({ kind: 'depth', [key]: value })}
          onPreview={(value) =>
            editing.preview(value === null ? null : { kind: 'depth', [key]: value })
          }
        />
      ))}
      <InspectorActionButton
        onClick={() => editing.commit({ kind: 'depth', ...DEFAULT_CAMERA_DEPTH })}
      >
        {translate('gallery.videoReview.spatialReset')}
      </InspectorActionButton>
    </div>
  );
}

const referenceLabels = {
  x: 'videoEditor.sidebar.motionAreaXLabel',
  y: 'videoEditor.sidebar.motionAreaYLabel',
  width: 'videoEditor.sidebar.widthLabel',
  height: 'videoEditor.sidebar.heightLabel',
} as const;
const FULL_REFERENCE = { x: 0, y: 0, width: 1, height: 1 };

export function MotionSpatialReferenceFields(props: SpatialFieldProps) {
  const editing = useMotionSpatialEditing(props);
  const accepted = props.motionRegion.spatialReference ?? FULL_REFERENCE;
  const displayed = editing.presented.spatialReference ?? FULL_REFERENCE;
  const limits = {
    x: 1 - accepted.width,
    y: 1 - accepted.height,
    width: 1 - accepted.x,
    height: 1 - accepted.y,
  };
  return (
    <div className="sniptale-parameter-stack" data-ui="video-editor.motion.spatial-reference">
      {(Object.keys(referenceLabels) as Array<keyof typeof referenceLabels>).map((key) => (
        <PreviewNumericRow
          key={key}
          enterBehavior="blur"
          label={translate(referenceLabels[key])}
          value={accepted[key] * 100}
          previewValue={displayed[key] * 100}
          unit="%"
          min={key === 'width' || key === 'height' ? Number.MIN_VALUE : 0}
          max={limits[key] * 100}
          step={0.1}
          precision={1}
          onPreview={(value) =>
            editing.preview(value === null ? null : { kind: 'reference', [key]: value / 100 })
          }
          onChange={(value) => editing.commit({ kind: 'reference', [key]: value / 100 })}
        />
      ))}
      <InspectorActionButton
        disabled={!props.motionRegion.spatialReference}
        onClick={() => editing.commit({ kind: 'reference', reset: true })}
      >
        {translate('videoEditor.sidebar.spatialReferenceReset')}
      </InspectorActionButton>
    </div>
  );
}

export function MotionSpatialMotionFields(props: SpatialFieldProps) {
  const editing = useMotionSpatialEditing(props);
  return (
    <SpatialMotionFields
      perspective={props.motionRegion.perspective}
      value={props.motionRegion.spatialMotion}
      onChange={(value) => editing.commit({ kind: 'motion', ...value })}
      onPreview={(value) => editing.preview(value ? { kind: 'motion', ...value } : null)}
    />
  );
}
