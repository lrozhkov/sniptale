import { translate } from '../../../../platform/i18n';
import { NumericValueField } from '../../../chrome/ui';
import { FieldShell } from './field-shared';

export function NumberField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <FieldShell label={props.label}>
      <NumericValueField
        className="!w-full"
        label={props.label}
        value={Number.isFinite(props.value) ? props.value : 0}
        min={props.min}
        max={props.max}
        precision={2}
        step={props.step}
        stepperLabels={{
          increase: `${props.label} ${translate('editor.compact.increaseAriaSuffix')}`,
          decrease: `${props.label} ${translate('editor.compact.decreaseAriaSuffix')}`,
        }}
        onChange={props.onChange}
        enterBehavior="blur"
      />
    </FieldShell>
  );
}
