import { useId, useLayoutEffect, useRef, useState } from 'react';
import { translate } from '../../../../platform/i18n';
import { NumberInput } from '@sniptale/ui/number-input';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { COMPACT_INLINE_VALUE_INPUT_CLASS_NAME } from '../../../../ui/compact-inspector-controls/interactive-control-style';
import { cx, focusTextInputAtEnd } from '../../../../ui/compact-inspector-controls/shared';
import { NumericStepper } from '../../../../ui/compact-inspector-controls/stepper';
import {
  isCssNumericLength,
  normalizeCssLengthInput,
  splitCssLength,
  stepCssLength,
} from './css-length';
import { Field } from './field-shell';

/** A pointer hold belongs to the selection lifetime in which its stepper was mounted. */
export function useNumericTargetBinding(target: Element | null | undefined) {
  const current = useRef({ target, generation: 0 });
  if (current.current.target !== target) {
    current.current = { target, generation: current.current.generation + 1 };
  }
  const binding = current.current;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return {
    key: binding.generation,
    isCurrent: () => mounted.current && current.current === binding,
  };
}

interface CssLengthInputProps {
  ariaLabel: string;
  compact?: boolean | undefined;
  defaultValue?: string | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
  onNormalizeInput?: ((rawValue: string, unit: string) => string) | undefined;
  onStep?: ((value: string, direction: -1 | 1) => string | null) | undefined;
  rawCss?: boolean | undefined;
  target?: Element | null | undefined;
  value: string;
}

/** Shared CSS length field reusing the canonical framed side stepper while keeping arbitrary CSS values. */
export function CssLengthInput(props: CssLengthInputProps) {
  const unitId = useId();
  const latestValueRef = useRef(props.value);
  latestValueRef.current = props.value;
  const binding = useNumericTargetBinding(props.target);
  const holdOriginRef = useRef<{ key: number; value: string } | null>(null);
  const [draft, setDraft] = useState(props.value);
  const draftRef = useRef(props.value);
  const committedRef = useRef(props.value);
  const composingRawRef = useRef(false);
  const updateDraft = (value: string) => {
    draftRef.current = value;
    setDraft(value);
  };
  useLayoutEffect(() => {
    if (!props.rawCss) return;
    draftRef.current = props.value;
    committedRef.current = props.value;
    composingRawRef.current = false;
    setDraft(props.value);
  }, [props.rawCss, props.target, props.value]);

  const { numberText, unit } = splitCssLength(props.value);
  const fallbackUnit = splitCssLength(props.defaultValue ?? '').unit;
  const showUnit =
    !props.rawCss &&
    (isCssNumericLength(props.value) || (!props.value.trim() && Boolean(fallbackUnit)));
  const inputValue = props.rawCss ? draft : showUnit ? numberText : props.value;
  const displayedUnit = unit || fallbackUnit || 'px';
  const { ref: inputRef, title: valueTitle } = useOverflowTitle<HTMLInputElement>(
    props.rawCss ? draft : props.value
  );

  const commitRaw = () => {
    if (!props.rawCss || !binding.isCurrent() || props.disabled) return;
    const raw = draftRef.current;
    const next = props.onNormalizeInput ? props.onNormalizeInput(raw, displayedUnit) : raw;
    if (next !== raw) updateDraft(next);
    if (next.trim() === committedRef.current.trim()) return;
    committedRef.current = next;
    latestValueRef.current = next;
    props.onChange(next);
  };
  const applyStep = (direction: -1 | 1, fromHold: boolean) => {
    if (!binding.isCurrent() || props.disabled) return;
    const current = props.rawCss ? draftRef.current : latestValueRef.current;
    const next = props.onStep
      ? props.onStep(current, direction)
      : stepCssLength(current, props.defaultValue, direction);
    if (next === null || next === current) return;
    if (fromHold && holdOriginRef.current?.key !== binding.key) {
      holdOriginRef.current = {
        key: binding.key,
        value: props.rawCss ? committedRef.current : latestValueRef.current,
      };
    }
    latestValueRef.current = next;
    if (props.rawCss) {
      updateDraft(next);
      committedRef.current = next;
    }
    props.onChange(next);
  };
  const canStep = (direction: -1 | 1) => {
    if (!props.onStep) return true;
    const current = props.rawCss ? draft : props.value;
    const next = props.onStep(current, direction);
    return next !== null && next !== current;
  };

  return (
    <div
      data-ui="shared.ui.compact-inspector.numeric-value-field"
      data-stepper-placement="sides"
      data-css-arbitrary={
        showUnit || (props.rawCss && splitCssLength(draft).unit) ? undefined : 'true'
      }
      className={cx(
        'group/compact-numeric relative flex w-full shrink-0 items-center gap-0',
        'sniptale-numeric-value sniptale-framed-stepper',
        props.compact && 'sniptale-design-review-stepper-compact',
        props.disabled && 'cursor-not-allowed opacity-55'
      )}
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          props.disabled ||
          event.target === inputRef.current ||
          (event.target instanceof Element && event.target.closest('button'))
        )
          return;
        event.preventDefault();
        focusTextInputAtEnd(inputRef.current);
      }}
    >
      <span className="sniptale-numeric-entry">
        <NumberInput
          ref={inputRef}
          aria-label={props.ariaLabel}
          data-design-review-raw-css-draft={props.rawCss ? 'true' : undefined}
          title={valueTitle}
          {...(showUnit
            ? { 'aria-describedby': unitId, size: Math.max(1, inputValue.length) }
            : {})}
          className={COMPACT_INLINE_VALUE_INPUT_CLASS_NAME}
          disabled={props.disabled}
          inputMode={props.rawCss ? 'text' : 'decimal'}
          type="text"
          value={inputValue}
          onNumericStep={(direction) => applyStep(direction, false)}
          onBlur={commitRaw}
          onCompositionStart={() => {
            composingRawRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRawRef.current = false;
          }}
          onKeyDown={(event) => {
            if (
              !props.rawCss ||
              composingRawRef.current ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commitRaw();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              updateDraft(committedRef.current);
              event.currentTarget.blur();
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              const direction = event.key === 'ArrowUp' ? 1 : -1;
              if (
                !canStep(direction) ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              applyStep(direction, false);
            }
          }}
          onChange={(event) => {
            if (!binding.isCurrent() || props.disabled) return;
            const rawValue = event.currentTarget.value;
            if (props.rawCss) {
              updateDraft(rawValue);
              return;
            }
            const next = props.onNormalizeInput
              ? props.onNormalizeInput(rawValue, displayedUnit)
              : normalizeCssLengthInput(rawValue, `0${displayedUnit}`);
            if (props.onNormalizeInput && next === latestValueRef.current) return;
            latestValueRef.current = next;
            props.onChange(next);
          }}
        />
        {showUnit ? (
          <span id={unitId} className="sniptale-numeric-unit">
            {displayedUnit}
          </span>
        ) : null}
      </span>
      <NumericStepper
        key={binding.key}
        disabled={props.disabled}
        disableDecrease={!canStep(-1)}
        disableIncrease={!canStep(1)}
        label={props.ariaLabel}
        labels={{
          decrease:
            props.rawCss && props.onStep
              ? `${props.ariaLabel} ${translate('editor.compact.decreaseAriaSuffix')}`
              : `${props.ariaLabel}: -1`,
          increase:
            props.rawCss && props.onStep
              ? `${props.ariaLabel} ${translate('editor.compact.increaseAriaSuffix')}`
              : `${props.ariaLabel}: +1`,
        }}
        onStep={(direction) => applyStep(direction, true)}
        onFinish={() => {
          if (holdOriginRef.current?.key === binding.key) holdOriginRef.current = null;
        }}
        onCancel={() => {
          const origin = holdOriginRef.current;
          if (origin?.key !== binding.key) return;
          holdOriginRef.current = null;
          if (
            binding.isCurrent() &&
            origin.value !== (props.rawCss ? committedRef.current : latestValueRef.current)
          ) {
            latestValueRef.current = origin.value;
            if (props.rawCss) {
              updateDraft(origin.value);
              committedRef.current = origin.value;
            }
            props.onChange(origin.value);
          }
        }}
      />
    </div>
  );
}

type NumericFieldProps = {
  defaultValue?: string | undefined;
  disabled: boolean;
  label: string;
  modified?: boolean | undefined;
  onChange: (value: string) => void;
  onReset?: (() => void) | undefined;
  rawCss?: boolean | undefined;
  onStep?: CssLengthInputProps['onStep'];
  stacked?: boolean | undefined;
  target?: Element | null | undefined;
  value: string;
};

export function NumericField(props: NumericFieldProps) {
  return (
    <Field
      className={props.stacked ? '!grid-cols-1 gap-1' : undefined}
      stacked={props.stacked}
      defaultValue={props.defaultValue}
      label={props.label}
      modified={props.modified}
      onReset={props.onReset}
    >
      <CssLengthInput
        ariaLabel={props.label}
        compact={props.stacked}
        defaultValue={props.defaultValue}
        disabled={props.disabled}
        target={props.target}
        rawCss={props.rawCss}
        onStep={props.onStep}
        value={props.value}
        onChange={props.onChange}
      />
    </Field>
  );
}
