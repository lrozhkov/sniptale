import { useState } from 'react';
import {
  cameraFields,
  cameraPresets,
  type CameraPreset,
} from '@sniptale/runtime-contracts/video/spatial';
import {
  defaultVirtualCamera,
  focalLengthMm,
} from '../../features/video/project/motion/virtual-camera';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  type CameraPerspective,
} from '../../features/video/project/motion/spatial';
import { translate } from '../../platform/i18n';
import { SelectField, SegmentedRow } from '../compact-inspector-controls';
import { PreviewNumericRow } from '../compact-inspector-controls/numeric-preview';

const groups = {
  position: ['x', 'y', 'z'],
  aim: ['targetX', 'targetY', 'fov'],
  focus: ['blur', 'focusDistance', 'focusRange'],
} as const;

export function CameraFields(props: {
  value: CameraPerspective | undefined;
  preview: CameraPerspective | undefined;
  keyed: boolean;
  onPreset(preset: CameraPreset): void;
  onChange(pose: CameraPerspective): void;
  onPreview(pose: CameraPerspective | null): void;
}) {
  const [group, setGroup] = useState<keyof typeof groups>('position');
  const camera = props.value?.camera;
  const preview = props.preview?.camera;
  const modeLabel = translate('gallery.videoReview.cameraMode');
  const groupLabel = translate('gallery.videoReview.cameraSettings');
  return (
    <>
      {!props.keyed ? (
        <SegmentedRow<'manual' | 'camera'>
          label={modeLabel}
          ariaLabel={modeLabel}
          columns={2}
          value={camera ? 'camera' : 'manual'}
          options={[
            { value: 'manual', label: translate('gallery.videoReview.cameraManual') },
            { value: 'camera', label: translate('gallery.videoReview.cameraVirtual') },
          ]}
          onChange={(mode) => {
            if ((mode === 'camera') === !!camera) return;
            props.onChange(
              mode === 'camera'
                ? { enabled: true, camera: defaultVirtualCamera() }
                : { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true }
            );
          }}
        />
      ) : null}
      {camera ? (
        <div className="sniptale-parameter-stack" data-ui="focus.camera">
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
          <SegmentedRow<keyof typeof groups>
            ariaLabel={groupLabel}
            label={groupLabel}
            columns={3}
            value={group}
            onChange={setGroup}
            options={[
              { value: 'position', label: translate('gallery.videoReview.cameraPosition') },
              { value: 'aim', label: translate('gallery.videoReview.cameraAim') },
              { value: 'focus', label: translate('gallery.videoReview.cameraFocus') },
            ]}
          />
          {groups[group].map((field) => {
            const limits = cameraFields[field];
            const angle = field === 'fov';
            const factor = angle ? 1 : 100;
            const patch = (value: number): CameraPerspective => ({
              enabled: true,
              camera: { ...camera, [field]: value / factor },
            });
            return (
              <PreviewNumericRow
                key={field}
                label={translate(`gallery.videoReview.camera_${field}`)}
                enterBehavior="blur"
                value={camera[field] * factor}
                previewValue={preview ? preview[field] * factor : undefined}
                unit={angle ? 'deg' : '%'}
                min={limits.min * factor}
                max={limits.max * factor}
                step={limits.step * factor}
                precision={1}
                onChange={(value) => props.onChange(patch(value))}
                onPreview={(value) => props.onPreview(value === null ? null : patch(value))}
              />
            );
          })}
          {group === 'aim' ? (
            <div className="text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.cameraLens')}{' '}
              {Math.round(focalLengthMm(preview?.fov ?? camera.fov))}{' '}
              {translate('gallery.videoReview.cameraMm')}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
