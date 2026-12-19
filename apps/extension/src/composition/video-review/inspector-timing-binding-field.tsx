import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';

type ReviewTimingBinding = 'timeline' | 'recording';

/** Adaptive timeline/recording ownership switch shared by Gallery inspectors. */
export function InspectorTimingBindingField(props: {
  value?: ReviewTimingBinding | undefined;
  disabled?: boolean | undefined;
  onChange(binding: ReviewTimingBinding): void;
}) {
  const disabled = Boolean(props.disabled);
  const value: ReviewTimingBinding = props.value ?? 'recording';
  const label = translate('gallery.videoReview.audioBinding');
  return (
    <fieldset
      disabled={disabled}
      className={[
        'm-0 min-w-0 border-0 p-0',
        'disabled:[&_button.sniptale-inspector-select]:cursor-not-allowed',
        'disabled:[&_button.sniptale-inspector-select]:opacity-55',
      ].join(' ')}
    >
      <SegmentedRow<ReviewTimingBinding>
        columns={2}
        label={label}
        ariaLabel={label}
        value={value}
        options={[
          {
            value: 'timeline',
            label: translate('gallery.videoReview.bindTimeline'),
            disabled,
          },
          {
            value: 'recording',
            label: translate('gallery.videoReview.bindRecording'),
            disabled,
          },
        ]}
        onChange={(next) => {
          if (!disabled && next !== value) props.onChange(next);
        }}
      />
    </fieldset>
  );
}
