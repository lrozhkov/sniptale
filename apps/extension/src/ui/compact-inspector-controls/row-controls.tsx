import React from 'react';
import { selectFieldOnEntry } from '@sniptale/ui/compact-inspector-controls/focus';
import { Search } from 'lucide-react';
import { OptionRowValue, OptionToggleIndicator } from './control-renderers';
import { cx } from './shared';
import { InspectorParameterRow, useInspectorLayout } from './layout';
import { InspectorFieldClear } from './text-field';

function getNodeTitle(value: React.ReactNode): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function OptionRow(props: {
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  label: React.ReactNode;
  value?: React.ReactNode | undefined;
  onToggle?: (() => void) | undefined;
}) {
  return (
    <button
      type="button"
      data-ui="shared.ui.compact-inspector.option-row"
      aria-pressed={props.active}
      disabled={props.disabled}
      onClick={props.onToggle}
      className={cx(
        'flex min-h-10 w-full items-center justify-between gap-3 rounded-[10px] border px-3',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_72%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-input)_62%,transparent)]',
        'text-left transition hover:border-[color:var(--sniptale-color-border-strong)]',
        props.disabled && 'cursor-not-allowed opacity-55'
      )}
    >
      <span
        className={[
          'min-w-0 text-[length:var(--sniptale-compact-font-size,12px)] font-semibold',
          'text-[color:var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        title={getNodeTitle(props.label)}
      >
        {props.label}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <OptionRowValue value={props.value} />
        <OptionToggleIndicator active={props.active === true} />
      </span>
    </button>
  );
}

export function StatusRow(props: { label: React.ReactNode; value: React.ReactNode }) {
  const inspector = useInspectorLayout();
  if (inspector && typeof props.label === 'string') {
    return (
      <InspectorParameterRow
        label={props.label}
        className="sniptale-static-parameter-row"
        dataUi="shared.ui.compact-inspector.status-row"
      >
        <span
          className="block min-w-0 [overflow-wrap:anywhere] text-right"
          title={getNodeTitle(props.value)}
        >
          {props.value}
        </span>
      </InspectorParameterRow>
    );
  }
  return (
    <div
      data-ui="shared.ui.compact-inspector.status-row"
      className={cx(
        'flex min-h-10 items-center justify-between gap-3 rounded-[10px] border px-3',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_72%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-input)_62%,transparent)]'
      )}
    >
      <span
        className={[
          'shrink-0 text-[length:var(--sniptale-compact-font-size,12px)] font-medium',
          'text-[color:var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        title={getNodeTitle(props.label)}
      >
        {props.label}
      </span>
      <span
        className={[
          'min-w-0 truncate text-right text-[length:var(--sniptale-compact-font-size,12px)] font-medium',
          'text-[color:var(--sniptale-color-text-primary)]',
        ].join(' ')}
        title={getNodeTitle(props.value)}
      >
        {props.value}
      </span>
    </div>
  );
}

export function SearchField(props: {
  label: string;
  clearLabel?: string;
  showClear?: boolean;
  className?: string;
  dataUi?: string;
  inputProps?: Pick<
    React.InputHTMLAttributes<HTMLInputElement>,
    | 'aria-activedescendant'
    | 'aria-autocomplete'
    | 'aria-controls'
    | 'aria-expanded'
    | 'autoFocus'
    | 'onClick'
    | 'onCompositionEnd'
    | 'onCompositionStart'
    | 'role'
  >;
  placeholder: string;
  value: string;
  disabled?: boolean;
  /** Suppress native suggestions and spelling assistance for literal queries. */
  disableTextAssistance?: boolean;
  onChange: (value: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  const localRef = React.useRef<HTMLInputElement>(null);
  const inputRef = props.inputRef ?? localRef;
  const assistance = props.disableTextAssistance
    ? { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'none', spellCheck: false }
    : {};
  return (
    <div className={cx('sniptale-inspector-search', props.className)} data-ui={props.dataUi}>
      <Search size={14} aria-hidden="true" />
      <input
        ref={inputRef}
        aria-label={props.label}
        type="search"
        onFocus={(event) => selectFieldOnEntry(event.currentTarget)}
        disabled={props.disabled}
        {...assistance}
        {...props.inputProps}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onKeyDown={props.onKeyDown}
      />
      {props.showClear !== false && props.value && !props.disabled ? (
        <InspectorFieldClear label={props.label} clearLabel={props.clearLabel} target={inputRef} />
      ) : null}
    </div>
  );
}
