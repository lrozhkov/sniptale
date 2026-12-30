import { translate } from '../platform/i18n';
import {
  manualCursorComposition,
  cursorModes,
  cursorRange,
  type CursorCompositionSettings,
} from '../features/video/project/motion/spatial';
import { SegmentedRow } from './compact-inspector-controls';
import { PreviewNumericRow } from './compact-inspector-controls/numeric-preview';

/** Both editors retain their own mutation and preview transactions. */
export function CameraFollowTargetControls(props: {
  showUnavailableStatus?: boolean;
  following: boolean;
  cursorAvailable: boolean;
  cursorPending?: boolean | undefined;
  onChange(following: boolean): void;
}) {
  const label = translate('editor.scene.cameraFollowTarget');
  return (
    <div
      className="sniptale-parameter-stack"
      data-ui="camera.followTarget"
      aria-busy={props.cursorPending}
    >
      <SegmentedRow<'manual' | 'cursor'>
        label={label}
        columns={2}
        ariaLabel={label}
        value={props.following ? 'cursor' : 'manual'}
        options={[
          { value: 'manual', label: translate('editor.scene.cameraFollowManual') },
          {
            value: 'cursor',
            label: translate('editor.scene.cameraFollowCursor'),
            disabled: !props.cursorAvailable,
            ...(!props.cursorAvailable && !props.cursorPending && !props.following
              ? { description: translate('videoEditor.sidebar.cursorFocusUnavailable') }
              : {}),
          },
        ]}
        onChange={(value) => props.onChange(value === 'cursor')}
      />
      {props.following &&
      props.showUnavailableStatus !== false &&
      !props.cursorAvailable &&
      !props.cursorPending ? (
        <p
          role="status"
          data-ui="camera.cursorStatus"
          className="min-w-0 px-2 text-xs/4 text-[var(--sniptale-color-text-muted)] [overflow-wrap:anywhere]"
        >
          {translate('videoEditor.sidebar.cursorFocusUnavailable')}
        </p>
      ) : null}
    </div>
  );
}

/** A short automatic camera surface keeps authored manual angles outside its transaction. */
export function CameraCompositionControls(props: {
  value?: CursorCompositionSettings | undefined;
  previewValue?: CursorCompositionSettings | undefined;
  onChange(value: CursorCompositionSettings): void;
  onPreview?(value: CursorCompositionSettings | null): void;
}) {
  const value = props.value ?? manualCursorComposition;
  const labels = {
    off: 'editor.scene.cameraCompositionOff',
    orbit: 'editor.scene.cameraCompositionOrbit',
    left: 'editor.scene.cameraCompositionLeft',
    right: 'editor.scene.cameraCompositionRight',
  } as const;
  const number = (key: 'amount' | 'smoothness') => (
    <PreviewNumericRow
      enterBehavior="blur"
      rangePresentation="field"
      label={translate(
        key === 'amount'
          ? 'editor.scene.cameraCompositionAmount'
          : 'editor.scene.cameraCompositionSmoothness'
      )}
      value={value[key] * 100}
      previewValue={props.previewValue ? props.previewValue[key] * 100 : undefined}
      unit="%"
      min={cursorRange.min * 100}
      max={cursorRange.max * 100}
      step={cursorRange.step * 100}
      precision={0}
      onPreview={(next) =>
        props.onPreview?.(next === null ? null : { ...value, [key]: next / 100 })
      }
      onChange={(next) => props.onChange({ ...value, [key]: next / 100 })}
    />
  );
  return (
    <div className="sniptale-parameter-stack" data-ui="camera.composition">
      <SegmentedRow<CursorCompositionSettings['mode']>
        columns={4}
        ariaLabel={translate('editor.scene.cameraComposition')}
        label={translate('editor.scene.cameraComposition')}
        value={value.mode}
        options={cursorModes.map((mode) => ({
          value: mode,
          label: translate(labels[mode]),
        }))}
        onChange={(mode) => props.onChange({ ...value, mode })}
      />
      {value.mode !== 'off' ? number('amount') : null}
      {number('smoothness')}
    </div>
  );
}
