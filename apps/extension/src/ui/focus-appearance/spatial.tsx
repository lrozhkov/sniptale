import {
  perspectiveFields,
  depthFields,
  perspectiveScale,
} from '@sniptale/runtime-contracts/video/spatial';
import type { QuickEditFocusKeyEasing } from '../../features/video/project/motion/focus-keyframes';
import { translate } from '../../platform/i18n';
import { SegmentedRow, ToggleField } from '../compact-inspector-controls';
import { PreviewNumericRow } from '../compact-inspector-controls/numeric-preview';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  type CameraPerspective,
  type CameraSpatialMotion,
} from '../../features/video/project/motion/spatial';

/** Motion authoring changes only pose data; the consuming editor owns drafts, Undo and persistence. */
export function SpatialMotionFields(props: {
  controlledByMode?: boolean;
  perspective?: CameraPerspective | undefined;
  value?: CameraSpatialMotion | undefined;
  onChange(value: CameraSpatialMotion): void;
  onPreview?(value: CameraSpatialMotion | null): void;
}) {
  const base = props.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  const value = props.value ?? {
    enabled: false,
    end: { ...base, rotateY: -base.rotateY },
    easing: 'ease-in-out',
  };
  return (
    <div className="sniptale-parameter-stack" data-ui="focus.spatialMotion">
      {!props.controlledByMode && (
        <ToggleField
          presentation="segments"
          label={translate('gallery.videoReview.spatialMotion')}
          value={value.enabled}
          onChange={(enabled) => props.onChange({ ...value, enabled })}
        />
      )}
      {value.enabled ? (
        <div
          className={
            props.controlledByMode
              ? 'sniptale-parameter-stack'
              : 'sniptale-parameter-stack sniptale-parameter-dependents'
          }
        >
          <SegmentedRow<'orbit' | 'rise' | 'roll'>
            columns={3}
            label={translate('gallery.videoReview.spatialMotionPreset')}
            ariaLabel={translate('gallery.videoReview.spatialMotionPreset')}
            value={
              value.end.rotateX !== base.rotateX
                ? 'rise'
                : value.end.rotateZ !== base.rotateZ
                  ? 'roll'
                  : 'orbit'
            }
            options={[
              { value: 'orbit', label: translate('gallery.videoReview.spatialMotionOrbit') },
              { value: 'rise', label: translate('gallery.videoReview.spatialMotionRise') },
              { value: 'roll', label: translate('gallery.videoReview.spatialMotionRoll') },
            ]}
            onChange={(preset) =>
              props.onChange({
                ...value,
                end: {
                  ...base,
                  enabled: true,
                  ...(preset === 'orbit'
                    ? { rotateY: -base.rotateY || -18 }
                    : preset === 'rise'
                      ? { rotateX: Math.max(-60, base.rotateX - 15) }
                      : { rotateZ: Math.min(180, base.rotateZ + 12) }),
                },
              })
            }
          />
          <SegmentedRow
            columns={2}
            label={translate('gallery.videoReview.spatialMotionEasing')}
            ariaLabel={translate('gallery.videoReview.spatialMotionEasing')}
            value={value.easing}
            options={[
              {
                value: 'linear' as const,
                label: translate('gallery.videoReview.transitionLinear'),
              },
              {
                value: 'ease-in-out' as const,
                label: translate('gallery.videoReview.transitionSmooth'),
              },
            ]}
            onChange={(easing) => props.onChange({ ...value, easing })}
          />
          {(['rotateX', 'rotateY', 'rotateZ'] as const).map((key) => (
            <PreviewNumericRow
              key={key}
              label={translate(
                key === 'rotateX'
                  ? 'gallery.videoReview.spatialMotionEndX'
                  : key === 'rotateY'
                    ? 'gallery.videoReview.spatialMotionEndY'
                    : 'gallery.videoReview.spatialMotionEndZ'
              )}
              value={value.end[key]}
              rangePresentation="field"
              min={perspectiveFields[key].min}
              max={perspectiveFields[key].max}
              unit="deg"
              step={perspectiveFields[key].step}
              precision={1}
              onPreview={(next) =>
                props.onPreview?.(
                  next === null ? null : { ...value, end: { ...value.end, [key]: next } }
                )
              }
              onChange={(next) => props.onChange({ ...value, end: { ...value.end, [key]: next } })}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function FocusKeyCurve(props: {
  value: QuickEditFocusKeyEasing | undefined;
  onChange(value: QuickEditFocusKeyEasing): void;
}) {
  const label = translate('gallery.videoReview.focusCurveType');
  return (
    <SegmentedRow<QuickEditFocusKeyEasing>
      columns={3}
      ariaLabel={label}
      label={label}
      value={props.value ?? 'ease-in-out'}
      options={[
        { value: 'linear', label: translate('gallery.videoReview.focusCurveLinear') },
        { value: 'ease-in-out', label: translate('gallery.videoReview.transitionSmooth') },
        { value: 'hold', label: translate('gallery.videoReview.focusKeyHold') },
      ]}
      onChange={props.onChange}
    />
  );
}

const perspectiveLabels = {
  rotateX: 'gallery.videoReview.perspectiveX',
  rotateY: 'gallery.videoReview.perspectiveY',
  rotateZ: 'gallery.videoReview.perspectiveZ',
  strength: 'gallery.videoReview.perspectiveStrength',
} as const;
export const depthLabels = {
  strength: 'gallery.videoReview.depthStrength',
  softness: 'gallery.videoReview.depthSoftness',
  x: 'gallery.videoReview.depthX',
  y: 'gallery.videoReview.depthY',
  width: 'gallery.videoReview.depthWidth',
} as const;

export function SpatialNumericField(props: {
  field: keyof typeof perspectiveLabels | keyof typeof depthLabels;
  kind: 'depth' | 'perspective';
  compactStrength?: boolean;
  value: number;
  previewValue?: number | undefined;
  disabled?: boolean;
  onChange(value: number): void;
  onPreview(value: number | null): void;
}) {
  const { field, kind } = props;
  const angle = kind === 'perspective' && field !== 'strength';
  const limits =
    kind === 'perspective'
      ? perspectiveFields[field as keyof typeof perspectiveFields]
      : depthFields[field as keyof typeof depthFields];
  const factor = angle ? 1 : kind === 'perspective' ? 100 * perspectiveScale : 100;
  const label =
    kind === 'perspective'
      ? perspectiveLabels[field as keyof typeof perspectiveLabels]
      : depthLabels[field as keyof typeof depthLabels];
  return (
    <PreviewNumericRow
      enterBehavior="blur"
      label={translate(label)}
      value={props.value * factor}
      previewValue={props.previewValue === undefined ? undefined : props.previewValue * factor}
      rangePresentation="field"
      unit={angle ? 'deg' : '%'}
      min={limits.min * factor}
      max={limits.max * factor}
      step={angle ? limits.step : 0.1}
      precision={1}
      disabled={props.disabled ?? false}
      onPreview={(value) => props.onPreview(value === null ? null : value / factor)}
      onChange={(value) => props.onChange(value / factor)}
    />
  );
}
