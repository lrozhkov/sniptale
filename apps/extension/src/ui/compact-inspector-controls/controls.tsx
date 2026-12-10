import './inspector-select.css';
import type React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { CompactColorSelector, type CompactColorSelectorProps } from '../color-selector';
import { CompactSelect, type CompactSelectOption } from './primitives';
import { CompactSegmentedSelector } from './control-renderers';
import { cx } from './shared';
import { InspectorParameterRow, useInspectorLayout } from './layout';
import { TextWithOverflowHint, useOverflowHintScope, useOverflowTitle } from './overflow-hint';
import { ProductGlassSwitch } from '@sniptale/ui/product-glass-controls';
import { translate } from '../../platform/i18n';
import { StateChoiceField, type StateChoiceLabels } from './state-choice';

/** Immediate boolean parameters retain the shared name/value construction. */
type ToggleFieldProps = {
  label: string;
  value: boolean;
  disabled?: boolean | undefined;
  showStatus?: boolean;
  onChange(value: boolean): void;
};

export function ToggleField(
  props: ToggleFieldProps & {
    presentation?: 'segments' | 'switch';
    allowSwitchFallback?: boolean | undefined;
    choiceLabels?: StateChoiceLabels | undefined;
    hideLabel?: boolean | undefined;
    description?: string | undefined;
  }
) {
  if (props.presentation !== 'segments') return <SwitchField {...props} />;

  function compactState({
    labelledBy,
    describedBy,
  }: {
    labelledBy?: string;
    describedBy?: string;
  }) {
    return (
      <ProductGlassSwitch
        role="switch"
        aria-label={labelledBy ? undefined : props.label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-checked={props.value}
        on={props.value}
        disabled={props.disabled}
        onClick={() => props.onChange(!props.value)}
      />
    );
  }
  return (
    <StateChoiceField
      label={props.label}
      value={props.value}
      disabled={props.disabled}
      hideLabel={props.hideLabel}
      description={props.description}
      onChange={props.onChange}
      labels={
        props.choiceLabels ?? [
          translate('shared.ui.stateChoice.off'),
          translate('shared.ui.stateChoice.on'),
        ]
      }
      shortLabels={
        props.choiceLabels
          ? undefined
          : [
              translate('shared.ui.stateChoice.shortOff'),
              translate('shared.ui.stateChoice.shortOn'),
            ]
      }
      compact={props.choiceLabels || props.allowSwitchFallback === false ? undefined : compactState}
    />
  );
}

function SwitchField(props: ToggleFieldProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const control = (
    <ProductGlassSwitch
      ref={trigger}
      role="switch"
      aria-label={props.label}
      aria-checked={props.value}
      on={props.value}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.value)}
    />
  );
  return (
    <InspectorParameterRow
      label={props.label}
      className={props.showStatus ? 'sniptale-status-parameter' : 'sniptale-boolean-parameter'}
      onActivate={() => trigger.current?.click()}
    >
      {props.showStatus ? (
        <div className="sniptale-switch-with-status">
          <span className="sniptale-switch-status" aria-hidden="true">
            <span data-current={props.value}>{translate('shared.ui.switch.enabled')}</span>
            <span data-current={!props.value}>{translate('shared.ui.switch.disabled')}</span>
          </span>
          {control}
        </div>
      ) : (
        control
      )}
    </InspectorParameterRow>
  );
}

/** Conditions and mixed boolean values retain native checkbox semantics in the value column. */
export function CheckboxField(props: {
  label: string;
  value: boolean;
  indeterminate?: boolean | undefined;
  shape?: 'square' | 'round';
  dataUi?: string | undefined;
  disabled?: boolean | undefined;
  onChange(value: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (input.current) input.current.indeterminate = props.indeterminate ?? false;
  });
  return (
    <InspectorParameterRow
      label={props.label}
      className="sniptale-boolean-parameter"
      onActivate={() => input.current?.click()}
    >
      <input
        ref={input}
        data-ui={props.dataUi}
        type="checkbox"
        className={cx(
          'sniptale-parameter-check',
          props.shape === 'round' && 'sniptale-parameter-check--round'
        )}
        aria-label={props.label}
        checked={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          props.onChange(event.currentTarget.checked);
          event.currentTarget.indeterminate = props.indeterminate ?? false;
        }}
      />
    </InspectorParameterRow>
  );
}

const FIELD_LABEL_CLASS_NAME = [
  'sniptale-interface-label',
  'flex-1 overflow-hidden text-ellipsis whitespace-nowrap',
  'text-[length:var(--sniptale-compact-font-size,12px)] font-semibold',
  'text-[color:var(--sniptale-color-text-secondary)]',
].join(' ');

const COLOR_TRIGGER_CLASS_NAME = [
  'ml-auto min-w-0 !w-[8.75rem] max-w-[58%] shrink-0',
  "[&_[data-ui='shared.ui.color-selector.trigger']]:h-8",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:rounded-[7px]",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:border-transparent",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:bg-transparent",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:px-0",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:shadow-none",
].join(' ');

const SELECT_FIELD_CONTAINER_CLASS_NAME = 'ml-auto min-w-0 !w-[8.75rem] max-w-[58%] shrink-0';

function getNodeTitle(value: React.ReactNode): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Stacked fields give the selector a full row; inline fields retain compact value sizing. */
export function ColorField({
  className,
  layout = 'inline',
  labelAccessory,
  ...props
}: CompactColorSelectorProps & {
  layout?: 'inline' | 'stacked';
  labelAccessory?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const inspector = useInspectorLayout();
  const useOverflow = useOverflowHintScope();
  const labelOverflow = useOverflowTitle<HTMLSpanElement>(props.label, { enabled: useOverflow });
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    props.onOpenChange?.(nextOpen);
  };

  if (inspector)
    return (
      <InspectorParameterRow
        label={props.label}
        labelAccessory={labelAccessory}
        stacked={layout === 'stacked'}
        dataUi="shared.ui.compact-inspector.color-field"
        className={className}
      >
        <div className="w-full min-w-0">
          <CompactColorSelector
            {...props}
            className="w-full min-w-0"
            onOpenChange={handleOpenChange}
          />
        </div>
      </InspectorParameterRow>
    );
  return (
    <div
      data-ui="shared.ui.compact-inspector.color-field"
      data-open={open ? 'true' : 'false'}
      className={cx(
        layout === 'stacked'
          ? 'flex w-full min-w-0 flex-col items-stretch gap-1'
          : cx(
              'flex min-h-10 w-full min-w-0 items-center justify-between gap-3 rounded-[10px] border px-3 py-1.5',
              'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-input)_62%,transparent)]',
              open
                ? 'border-[color:var(--sniptale-color-border-accent-strong)]'
                : 'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_72%,transparent)]'
            ),
        className
      )}
    >
      <span
        className={cx('min-w-0', FIELD_LABEL_CLASS_NAME)}
        ref={labelOverflow.ref}
        title={useOverflow ? labelOverflow.title : props.label}
      >
        {props.label}
        {labelAccessory}
      </span>
      <CompactColorSelector
        {...props}
        className={layout === 'stacked' ? 'w-full min-w-0' : COLOR_TRIGGER_CLASS_NAME}
        onOpenChange={handleOpenChange}
      />
    </div>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  hideLabel?: boolean;
  placeholder?: string | undefined;
  value: T | '';
  options: readonly CompactSelectOption<T>[];
  onChange: (value: T) => void;
  className?: string | undefined;
  disabled?: boolean | undefined;
  menuClassName?: string | undefined;
  selectClassName?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const inspector = useInspectorLayout();
  const useOverflow = useOverflowHintScope();

  const selectProps = {
    'aria-label': props.label,
    value: props.value,
    ...(props.placeholder === undefined ? {} : { placeholder: props.placeholder }),
    options: props.options,
    onChange: props.onChange,
    disabled: props.disabled,
    onOpenChange: setOpen,
    ...(props.menuClassName === undefined ? {} : { menuClassName: props.menuClassName }),
  };

  if (inspector)
    return (
      <InspectorParameterRow
        label={props.label}
        hideLabel={props.hideLabel}
        dataUi="shared.ui.compact-inspector.select-field"
        className={props.className}
      >
        <CompactSelect {...selectProps} appearance="plain" className={props.selectClassName} />
      </InspectorParameterRow>
    );

  return (
    <div
      data-ui="shared.ui.compact-inspector.select-field"
      data-open={open ? 'true' : 'false'}
      data-compact-select-menu-bounds="parameter"
      className={cx(
        'flex min-h-8 w-full min-w-0 items-center justify-between gap-2',
        props.className
      )}
    >
      {useOverflow ? (
        <span className="min-w-0" data-compact-select-menu-label="">
          <TextWithOverflowHint
            className={cx('block min-w-0 truncate', FIELD_LABEL_CLASS_NAME)}
            text={props.label}
          />
        </span>
      ) : (
        <span
          className={cx('min-w-0', FIELD_LABEL_CLASS_NAME)}
          data-compact-select-menu-label=""
          title={props.label}
        >
          {props.label}
        </span>
      )}
      <CompactSelect
        {...selectProps}
        className={props.selectClassName}
        containerClassName={SELECT_FIELD_CONTAINER_CLASS_NAME}
      />
    </div>
  );
}

export function SegmentedRow<T extends string>(props: {
  ariaLabel: string;
  columns?: 2 | 3 | 4 | 5;
  label?: React.ReactNode | undefined;
  layout?: 'inline' | 'stacked';
  showOptionLabels?: boolean | undefined;
  options: Array<{
    disabled?: boolean;
    description?: string;
    icon?: React.ReactNode;
    label: string;
    value: T;
  }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const columns = props.columns ?? 3;
  const inspector = useInspectorLayout();
  const useOverflow = useOverflowHintScope();
  const stacked = props.layout === 'stacked';
  const selector = (
    <CompactSegmentedSelector
      ariaLabel={props.ariaLabel}
      columns={columns}
      onChange={props.onChange}
      options={props.options}
      showOptionLabels={props.showOptionLabels}
      value={props.value}
    />
  );

  if (props.label === undefined) {
    return inspector ? <div className="sniptale-parameter-unlabelled">{selector}</div> : selector;
  }

  if (inspector)
    return (
      <InspectorParameterRow
        label={typeof props.label === 'string' ? props.label : props.ariaLabel}
        stacked={stacked}
        dataUi="shared.ui.compact-inspector.segmented-field"
      >
        {selector}
      </InspectorParameterRow>
    );

  return (
    <div
      data-ui="shared.ui.compact-inspector.segmented-field"
      className={cx(
        stacked
          ? 'grid min-h-10 gap-2 rounded-[10px] px-3 py-2'
          : 'flex min-h-10 items-center justify-between gap-3 rounded-[10px] px-3 py-1.5',
        'border border-transparent'
      )}
    >
      {useOverflow && typeof props.label === 'string' ? (
        <TextWithOverflowHint
          className={cx(stacked ? 'min-w-0' : 'min-w-0 shrink-0', FIELD_LABEL_CLASS_NAME)}
          text={props.label}
        />
      ) : (
        <span
          className={cx(stacked ? 'min-w-0' : 'min-w-0 shrink-0', FIELD_LABEL_CLASS_NAME)}
          title={useOverflow ? undefined : getNodeTitle(props.label)}
        >
          {props.label}
        </span>
      )}
      {selector}
    </div>
  );
}
