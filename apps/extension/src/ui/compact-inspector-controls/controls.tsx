import './inspector-select.css';
import type React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpLeft,
  ArrowUp,
  ArrowUpRight,
  ArrowLeft,
  Dot,
  ArrowRight,
  ArrowDownLeft,
  ArrowDown,
  ArrowDownRight,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { CompactColorSelector, type CompactColorSelectorProps } from '../color-selector';
import { CompactSelect, type CompactSelectOption } from './primitives';
import { CompactSegmentedSelector, type SegmentedChoiceProps } from './control-renderers';
import { cx } from './shared';
import { InspectorParameterRow, useInspectorLayout } from './layout';
import { TextWithOverflowHint, useOverflowHintScope, useOverflowTitle } from './overflow-hint';
import { ProductGlassSwitch } from '@sniptale/ui/product-glass-controls';
import { translate } from '../../platform/i18n';
import { StateChoiceField, type StateChoiceLabels } from './state-choice';

export function CompactStateButton({
  value,
  onChange,
  showStatus,
  ...button
}: Pick<ToggleFieldProps, 'value' | 'onChange' | 'disabled' | 'showStatus'> &
  Pick<
    React.ComponentPropsWithRef<'button'>,
    'ref' | 'aria-label' | 'aria-labelledby' | 'aria-describedby'
  >) {
  const label = value ? 'shared.ui.stateChoice.shortOn' : 'shared.ui.stateChoice.shortOff';
  return (
    <ProductGlassSwitch
      {...button}
      data-state-label={showStatus ? undefined : translate(label)}
      role="switch"
      aria-checked={value}
      on={value}
      onClick={() => onChange(!value)}
    />
  );
}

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
    labelAccessory?: React.ReactNode;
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
      <CompactStateButton
        aria-label={labelledBy ? undefined : props.label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  }
  return (
    <StateChoiceField
      label={props.label}
      value={props.value}
      disabled={props.disabled}
      labelAccessory={props.labelAccessory}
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
    <CompactStateButton
      ref={trigger}
      showStatus={!!props.showStatus}
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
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
  standalone?: boolean | undefined;
  className?: string | undefined;
  title?: string | undefined;
  dataUi?: string | undefined;
  disabled?: boolean | undefined;
  onChange(value: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (input.current) input.current.indeterminate = props.indeterminate ?? false;
  });
  const control = (
    <input
      ref={input}
      data-ui={props.dataUi}
      type="checkbox"
      className={cx(
        'sniptale-parameter-check',
        props.shape === 'round' && 'sniptale-parameter-check--round',
        props.standalone && props.className
      )}
      aria-label={props.label}
      title={props.title}
      checked={props.value}
      disabled={props.disabled}
      onChange={(event) => {
        props.onChange(event.currentTarget.checked);
        event.currentTarget.indeterminate = props.indeterminate ?? false;
      }}
    />
  );
  if (props.standalone) return control;
  return (
    <InspectorParameterRow
      label={props.label}
      className={cx('sniptale-boolean-parameter', props.className)}
      onActivate={() => input.current?.click()}
    >
      {control}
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
  valueAccessory,
  ...props
}: CompactColorSelectorProps & {
  layout?: 'inline' | 'stacked';
  labelAccessory?: React.ReactNode;
  valueAccessory?: React.ReactNode;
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
        labelAccessory={
          labelAccessory && layout === 'inline' ? (
            <span className="inline-flex me-5">{labelAccessory}</span>
          ) : (
            labelAccessory
          )
        }
        stacked={layout === 'stacked'}
        dataUi="shared.ui.compact-inspector.color-field"
        className={className}
      >
        <div className={cx('w-full min-w-0', !!valueAccessory && 'flex items-center gap-1')}>
          <CompactColorSelector
            {...props}
            className="w-full min-w-0"
            onOpenChange={handleOpenChange}
          />
          {valueAccessory}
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
      {valueAccessory}
    </div>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  labelAccessory?: React.ReactNode;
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
        stacked={Boolean(props.hideLabel)}
        labelAccessory={props.labelAccessory}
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
      {props.labelAccessory}
      <CompactSelect
        {...selectProps}
        className={props.selectClassName}
        containerClassName={SELECT_FIELD_CONTAINER_CLASS_NAME}
      />
    </div>
  );
}

export function SegmentedRow<T extends string>(
  props: SegmentedChoiceProps<T> & {
    columns?: 2 | 3 | 4 | 5;
    label?: React.ReactNode | undefined;
    layout?: 'inline' | 'stacked';
  }
) {
  const columns = props.columns ?? 3;
  const inspector = useInspectorLayout();
  const useOverflow = useOverflowHintScope();
  const stacked = props.layout === 'stacked';
  const selector = (
    <CompactSegmentedSelector
      ariaLabel={props.ariaLabel}
      placeholder={props.placeholder}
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

export const ANCHOR_GRID_OPTIONS = [
  ['top-left', ArrowUpLeft],
  ['top', ArrowUp],
  ['top-right', ArrowUpRight],
  ['left', ArrowLeft],
  ['center', Dot],
  ['right', ArrowRight],
  ['bottom-left', ArrowDownLeft],
  ['bottom', ArrowDown],
  ['bottom-right', ArrowDownRight],
] as const;

export type AnchorGridValue = (typeof ANCHOR_GRID_OPTIONS)[number][0];

export function AnchorGridField(props: {
  label: string;
  value: AnchorGridValue | null;
  dataUi?: string | undefined;
  onChange(anchor: AnchorGridValue): void;
}) {
  return (
    <InspectorParameterRow label={props.label}>
      <div
        role="group"
        aria-label={props.label}
        data-ui={props.dataUi}
        data-inspector-choices=""
        className="grid w-max grid-cols-3 gap-1"
      >
        {ANCHOR_GRID_OPTIONS.map(([anchor, Icon]) => (
          <ContentToolbarButton
            key={anchor}
            tone="property"
            title={translate(`gallery.videoReview.watermarkAnchor_${anchor}`)}
            aria-pressed={anchor === props.value}
            onClick={() => props.onChange(anchor)}
          >
            <Icon size={14} aria-hidden="true" />
          </ContentToolbarButton>
        ))}
      </div>
    </InspectorParameterRow>
  );
}
