import { useState, type ReactNode } from 'react';
import {
  cameraFields,
  cameraPositionFields,
  cameraPresets,
  type CameraPreset,
} from '@sniptale/runtime-contracts/video/spatial';
import {
  defaultVirtualCamera,
  focalLengthMm,
  positionCamera,
  positionForPose,
} from '../../features/video/project/motion/virtual-camera';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  type CameraPerspective,
} from '../../features/video/project/motion/spatial';
import { translate } from '../../platform/i18n';
import { SelectField } from '../compact-inspector-controls';
import { InspectorDisclosureView } from '../compact-inspector-controls/disclosure';
import { PreviewNumericRow } from '../compact-inspector-controls/numeric-preview';

function CameraDetails(props: { label: string; children: ReactNode; summary?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <InspectorDisclosureView
      label={props.label}
      {...(props.summary ? { summary: props.summary } : {})}
      dataUi="focus.camera.details"
      open={open}
      onOpenChange={setOpen}
      variant="structural"
      summaryLayout="inline"
      atomicToggle
      bodyClassName="sniptale-parameter-stack"
    >
      {open ? props.children : null}
    </InspectorDisclosureView>
  );
}

export function CameraFields(props: {
  value: CameraPerspective | undefined;
  preview: CameraPerspective | undefined;
  keyed: boolean;
  manualFocus?: boolean | undefined;
  children?: ReactNode;
  cursor?: ReactNode;
  onPreset(preset: CameraPreset): void;
  onChange(pose: CameraPerspective): void;
  onPreview(pose: CameraPerspective | null): void;
}) {
  const [invalid, setInvalid] = useState(false);
  const pose = props.value ?? DEFAULT_CAMERA_PERSPECTIVE;
  const camera = pose.camera ?? defaultVirtualCamera();
  const preview = props.preview?.camera;
  const position = positionForPose(pose);
  const displayed = props.preview && positionForPose(props.preview);
  function commit(value: CameraPerspective | null) {
    setInvalid(!value);
    if (value) props.onChange(value);
    else props.onPreview(null);
  }
  function lens(field: keyof typeof cameraFields) {
    const limits = cameraFields[field];
    const angle = field === 'fov';
    const zoom = field === 'distance';
    const factor = angle ? 1 : 100;
    const show = (value: number) => (zoom ? 100 / value : value * factor);
    const patch = (value: number) => ({
      ...pose,
      enabled: true,
      camera: { ...camera, [field]: zoom ? 100 / value : value / factor },
    });
    return (
      <PreviewNumericRow
        key={field}
        label={translate(`gallery.videoReview.camera_${field}`)}
        enterBehavior="blur"
        value={show(camera[field])}
        previewValue={preview ? show(preview[field]) : undefined}
        unit={angle ? 'deg' : '%'}
        min={show(zoom ? limits.max : limits.min)}
        max={show(zoom ? limits.min : limits.max)}
        step={zoom ? 1 : limits.step * factor}
        precision={1}
        onChange={(value) => commit(patch(value))}
        onPreview={(value) => props.onPreview(value === null ? null : patch(value))}
      />
    );
  }
  return (
    <div className="sniptale-parameter-stack" data-ui="focus.camera">
      {lens('targetX')}
      {lens('targetY')}
      {lens('distance')}
      {props.children}
      <CameraDetails
        label={translate('gallery.videoReview.cameraPosition')}
        summary={
          Math.round(focalLengthMm(preview?.fov ?? camera.fov)) +
          ' ' +
          translate('gallery.videoReview.cameraMm')
        }
      >
        {lens('fov')}
        {(['x', 'y', 'z'] as const).map((field) => {
          const limits = cameraPositionFields[field];
          const patch = (value: number) =>
            positionCamera({ ...pose, enabled: true }, { [field]: value / 100 });
          return (
            <PreviewNumericRow
              key={field}
              label={translate(`gallery.videoReview.camera_${field}`)}
              enterBehavior="blur"
              value={position[field] * 100}
              previewValue={displayed ? displayed[field] * 100 : undefined}
              unit="%"
              min={limits.min * 100}
              max={limits.max * 100}
              step={limits.step * 100}
              precision={2}
              onChange={(value) => commit(patch(value))}
              onPreview={(value) => props.onPreview(value === null ? null : patch(value))}
            />
          );
        })}
        {invalid ? (
          <p role="alert">{translate('gallery.videoReview.cameraPositionInvalid')}</p>
        ) : null}
      </CameraDetails>
      {!props.manualFocus ? (
        <CameraDetails label={translate('gallery.videoReview.cameraFocus')}>
          {lens('blur')}
          {lens('focusDistance')}
          {lens('focusRange')}
        </CameraDetails>
      ) : null}
      {props.cursor ? (
        <CameraDetails label={translate('gallery.videoReview.cameraCursor')}>
          {props.cursor}
        </CameraDetails>
      ) : null}
      {!props.keyed ? (
        <SelectField<CameraPreset>
          label={translate('gallery.videoReview.cameraMove')}
          placeholder={translate('gallery.videoReview.cameraAddKeys')}
          value=""
          options={cameraPresets.map((value) => ({
            value,
            label: translate(`gallery.videoReview.cameraPreset_${value}`),
          }))}
          onChange={props.onPreset}
        />
      ) : null}
    </div>
  );
}
