import { CompactColorSelector } from '../../../../ui/color-selector';
import { CompactSelect } from '../../../../ui/compact-inspector-controls';
import { WORKSPACE_COLOR_PALETTE } from '../../../../ui/workspace-color-palettes';
import { Field } from './field-shell';

export function ColorField(props: {
  defaultValue?: string | undefined;
  disabled: boolean;
  label: string;
  modified?: boolean | undefined;
  onChange: (value: string) => void;
  onReset?: (() => void) | undefined;
  stacked?: boolean | undefined;
  value: string;
}) {
  return (
    <Field
      defaultValue={props.defaultValue}
      label={props.label}
      modified={props.modified}
      onReset={props.onReset}
      stacked={props.stacked ?? false}
    >
      <CompactColorSelector
        layerClassName="sniptale-design-review-focus-layer"
        disabled={props.disabled}
        nativeValuePointerEditing
        floatingPlacement="side"
        label={props.label}
        palette={WORKSPACE_COLOR_PALETTE}
        recentColors={[props.defaultValue ?? '', props.value].filter(Boolean)}
        title={props.label}
        triggerVariant="swatch"
        value={props.value || props.defaultValue || '#000000'}
        onChange={props.onChange}
      />
    </Field>
  );
}

export function SelectField<T extends string>(props: {
  defaultValue?: string | undefined;
  disabled: boolean;
  label: string;
  modified?: boolean | undefined;
  onChange: (value: T) => void;
  onReset?: (() => void) | undefined;
  options: Array<{ value: T; label: string }>;
  value: T | '';
}) {
  return (
    <Field
      defaultValue={props.defaultValue}
      label={props.label}
      modified={props.modified}
      onReset={props.onReset}
    >
      <CompactSelect
        menuClassName="sniptale-design-review-focus-layer"
        appearance="plain"
        aria-label={props.label}
        disabled={props.disabled}
        value={props.value}
        options={props.options}
        onChange={props.onChange}
      />
    </Field>
  );
}
