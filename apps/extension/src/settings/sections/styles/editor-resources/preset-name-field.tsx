import type { KeyboardEventHandler, RefObject } from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { translate } from '../../../../platform/i18n';
import { InspectorFieldClear } from '../../../../ui/compact-inspector-controls/text-field';

/** Resource editors retain their own name draft, input ref, and save authority. */
export function ResourcePresetNameField(props: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  disabled: boolean;
  onChange: (name: string) => void;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  autoFocus?: boolean;
  maxLength?: number;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}) {
  const label = props.label ?? translate('settings.editor.presetName');
  const ariaLabel = props.ariaLabel ?? label;
  const placeholder = props.placeholder ?? label;
  return (
    <label
      className={[
        'grid gap-1 text-[13px] leading-[18px] font-medium',
        'text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
    >
      {label}
      <div className="sniptale-text-value" data-framed="">
        <ProductInput
          ref={props.inputRef}
          aria-label={ariaLabel}
          autoFocus={props.autoFocus}
          disabled={props.disabled}
          maxLength={props.maxLength ?? 80}
          placeholder={placeholder}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={props.onKeyDown}
          value={props.value}
        />
        {!props.disabled && props.value.length > 0 ? (
          <InspectorFieldClear label={ariaLabel} target={props.inputRef} />
        ) : null}
      </div>
    </label>
  );
}
