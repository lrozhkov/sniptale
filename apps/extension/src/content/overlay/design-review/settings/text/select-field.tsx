import { CompactSelect } from '../../../../../ui/compact-inspector-controls';
import { Field } from '../field-shell';
import type { TextSelectOption } from './options';

export function TextSelectField(props: {
  className?: string | undefined;
  defaultValue?: string | undefined;
  disabled: boolean;
  label: string;
  modified?: boolean | undefined;
  onChange: (value: string) => void;
  onReset?: (() => void) | undefined;
  options: readonly TextSelectOption[];
  stacked?: boolean | undefined;
  value: string;
}) {
  return (
    <Field
      className={props.className}
      defaultValue={props.defaultValue}
      label={props.label}
      modified={props.modified}
      onReset={props.onReset}
      stacked={props.stacked}
    >
      <CompactSelect
        menuClassName="sniptale-design-review-focus-layer"
        appearance="plain"
        aria-label={props.label}
        disabled={props.disabled}
        options={props.options}
        value={props.value}
        onChange={props.onChange}
      />
    </Field>
  );
}
