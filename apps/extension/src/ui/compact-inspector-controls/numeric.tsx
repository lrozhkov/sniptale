import { hasFieldFocus } from '@sniptale/ui/compact-inspector-controls/focus';
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { NumberInput } from '@sniptale/ui/number-input';
import { translate } from '../../platform/i18n';
import { COMPACT_INLINE_VALUE_INPUT_CLASS_NAME } from './interactive-control-style';
import {
  clampNumber,
  cx,
  formatCompactEditNumber,
  resolveCompactUnitLabel,
  type CompactInspectorNumericScrub,
  type CompactInspectorUnit,
} from './shared';
import { NumericRangeScrub, rangeKeyboardValue, snapRangeProposal } from './numeric-range-scrub';
import './inspector-numeric-fields.css';
import { NumericStepper, type NumericStepperLabels } from './stepper';
import { useValueDrag } from './value-drag';
import { dragStepsPerPixel } from './value-drag-motion';
import { useNumericValueFieldState } from './numeric-value-state';
import { TextWithOverflowHint } from './overflow-hint';
import { useInspectorLayout } from './layout';

export interface NumericValueFieldProps {
  /** Enter commits then advances by default; blur ends an isolated inspector edit. */
  enterBehavior?: 'next' | 'blur' | undefined;
  className?: string | undefined;
  /** Control density: 'compact' uses the 28px toolbar height and tight side steppers. */
  density?: 'default' | 'compact' | undefined;
  disabled?: boolean | undefined;
  /** Focus presentation: 'accent-box' draws an accent border box, 'quiet' a thin accent line. */
  focusAppearance?: 'accent-box' | 'quiet' | undefined;
  invalid?: boolean | undefined;
  /** Let unmodified Up and Down apply the field's existing exact step. */
  keyboardStep?: boolean | undefined;
  /** Localized accessible names for the decrement and increment buttons. */
  stepperLabels?: NumericStepperLabels | undefined;
  stepperDensity?: 'compact' | 'paired' | undefined;
  stepperPlacement?: 'sides' | 'none' | undefined;
  label: string;
  max?: number | undefined;
  min?: number | undefined;
  normalizeValue?: ((value: number) => number) | undefined;
  /** Optional domain step mapping, e.g. the next irregular media boundary. */
  getStepValue?: ((value: number, direction: 1 | -1) => number) | undefined;
  onCommitValue: (value: number) => void;
  onPreviewValue: (value: number) => void;
  /** Release a consumer-owned preview after a canceled or unchanged stepper hold. */
  onCancelValue?: ((origin: number | null) => void) | undefined;
  precision?: number | undefined;
  scrub?: CompactInspectorNumericScrub | undefined;
  step?: number | undefined;
  unit?: CompactInspectorUnit | undefined;
  value: number | null;
}

type ImmediateNumericProps = Omit<
  NumericValueFieldProps,
  'onCommitValue' | 'onPreviewValue' | 'onCancelValue'
> & {
  /** Apply each valid draft and step once, without an additional release commit. */
  onChange(value: number): void;
};

function alreadyApplied() {}

export function NumericValueField(input: NumericValueFieldProps | ImmediateNumericProps) {
  const props: NumericValueFieldProps =
    'onChange' in input
      ? { ...input, onPreviewValue: input.onChange, onCommitValue: alreadyApplied }
      : input;
  const step = props.step ?? 1;
  const unit = props.unit ?? '';
  const state = useNumericValueFieldState({
    onDraftValue: 'onChange' in input ? input.onChange : undefined,
    enterBehavior: props.enterBehavior,
    max: props.max,
    min: props.min,
    normalizeValue: props.normalizeValue,
    getStepValue: props.getStepValue,
    onCommitValue: props.onCommitValue,
    onPreviewValue: props.onPreviewValue,
    onCancelValue: props.onCancelValue,
    precision: props.precision,
    step,
    unit,
    value: props.value,
  });

  return <NumericValueFieldView props={props} state={state} />;
}

function NumericValueFieldView({
  props,
  state,
}: {
  props: NumericValueFieldProps;
  state: ReturnType<typeof useNumericValueFieldState>;
}) {
  const currentValue = state.editing ? state.draftValue : props.value;
  const [pointerFocus, setPointerFocus] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const committedState = useRef(state);
  useLayoutEffect(() => {
    committedState.current = state;
  }, [state]);
  const showStepper = props.stepperPlacement !== 'none';
  const drag = useValueDrag({
    stepsPerPixel: dragStepsPerPixel(props),
    disabled: !showStepper || props.disabled || state.editing,
    move: (steps) => state.previewStep(steps > 0 ? 1 : -1, Math.abs(steps)),
    finish: state.finishStep,
    cancel: state.cancelStep,
    edit: () => {
      setPointerFocus(true);
      state.inputRef.current?.focus();
    },
  });
  const stepWithWheel = useEffectEvent((event: WheelEvent) => {
    if (
      props.disabled ||
      !hasFieldFocus(state.inputRef.current) ||
      event.defaultPrevented ||
      !event.cancelable ||
      !event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    state.applyStep(event.deltaY < 0 ? 1 : -1);
  });
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => stepWithWheel(event);
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);
  const value = (
    <>
      <NumericValueInput
        label={props.label}
        draft={state.draft}
        mixed={props.value === null}
        disabled={props.disabled === true}
        keyboardStep={props.keyboardStep !== false}
        stateRef={committedState}
        pointerFocus={pointerFocus}
        setPointerFocus={setPointerFocus}
      />
      <NumericUnitLabel state={state} />
    </>
  );
  return (
    <div
      ref={frame}
      data-ui="shared.ui.compact-inspector.numeric-value-field"
      data-density={props.density === 'compact' ? 'compact' : undefined}
      data-stepper-density={props.stepperDensity}
      data-stepper-placement={showStepper ? 'sides' : undefined}
      data-focus-appearance={props.focusAppearance ?? 'accent-box'}
      className={cx(
        'group/compact-numeric relative flex',
        props.density === 'compact'
          ? 'min-w-0 w-[6.25rem] items-center'
          : 'w-[6.25rem] shrink-0 items-center',
        'gap-0',
        'sniptale-numeric-value',
        showStepper && 'sniptale-framed-stepper',
        props.invalid &&
          'border-[color:var(--sniptale-color-danger)] text-[color:var(--sniptale-color-danger)]',
        props.disabled && 'cursor-not-allowed opacity-55',
        props.className
      )}
    >
      <span
        className="sniptale-numeric-entry"
        {...drag}
        onPointerDown={(event) => {
          if (event.button !== 0 || props.disabled || event.target === state.inputRef.current)
            return;
          event.preventDefault();
          setPointerFocus(true);
          state.inputRef.current?.focus();
        }}
      >
        {value}
      </span>
      {showStepper ? (
        <NumericStepper
          disabled={props.disabled}
          label={props.label}
          labels={props.stepperLabels}
          disableDecrease={
            !props.getStepValue &&
            currentValue !== null &&
            props.min !== undefined &&
            currentValue <= props.min
          }
          disableIncrease={
            !props.getStepValue &&
            currentValue !== null &&
            props.max !== undefined &&
            currentValue >= props.max
          }
          onStep={state.previewStep}
          onFinish={state.finishStep}
          onCancel={state.cancelStep}
        />
      ) : null}
    </div>
  );
}

const NumericValueInput = memo(function NumericValueInput({
  label,
  draft,
  mixed,
  disabled,
  keyboardStep,
  stateRef,
  pointerFocus,
  setPointerFocus,
}: {
  label: string;
  draft: string;
  mixed: boolean;
  disabled: boolean;
  keyboardStep: boolean;
  stateRef: RefObject<ReturnType<typeof useNumericValueFieldState>>;
  pointerFocus: boolean;
  setPointerFocus(value: boolean): void;
}) {
  return (
    <NumberInput
      ref={stateRef.current.inputRef}
      data-pointer-focus={pointerFocus || undefined}
      aria-label={label}
      disabled={disabled}
      inputMode="decimal"
      size={Math.max(1, draft.length)}
      type="text"
      value={draft}
      placeholder={mixed ? '—' : undefined}
      onFocus={(event) => stateRef.current.handleFocus(event, disabled)}
      onChange={(event) => stateRef.current.handleChange(event)}
      onBlur={() => {
        setPointerFocus(false);
        stateRef.current.commitDraft();
      }}
      onKeyDown={(event) => {
        setPointerFocus(false);
        if (
          keyboardStep &&
          !disabled &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown')
        ) {
          event.preventDefault();
          event.stopPropagation();
          stateRef.current.applyStep(event.key === 'ArrowUp' ? 1 : -1);
          return;
        }
        stateRef.current.handleKeyDown(event);
      }}
      onPointerDown={(event) => {
        setPointerFocus(true);
        stateRef.current.handlePointerDown(event);
      }}
      className={COMPACT_INLINE_VALUE_INPUT_CLASS_NAME}
    />
  );
});

function NumericUnitLabel({ state }: { state: ReturnType<typeof useNumericValueFieldState> }) {
  if (!state.unitLabel) {
    return null;
  }

  return <span className="sniptale-numeric-unit">{state.unitLabel}</span>;
}

/** Hosts may inherit compact font/height CSS variables; unset values retain shared defaults. */
export interface NumericRowProps extends NumericValueFieldProps {
  appearance?: 'surface' | 'plain';
  className?: string;
  labelVisible?: boolean;
  revealScrub?: boolean;
  rangePresentation?: 'field' | undefined;
}

export function NumericRow({
  appearance = 'surface',
  className,
  label,
  labelVisible = true,
  revealScrub = false,
  rangePresentation,
  scrub: requestedScrub,
  ...props
}: NumericRowProps) {
  const inspector = useInspectorLayout();
  const hasExactScrubRange = Boolean(
    requestedScrub &&
    requestedScrub.min < requestedScrub.max &&
    requestedScrub.toValue === undefined &&
    requestedScrub.value === undefined &&
    (props.min === undefined || props.min === requestedScrub.min) &&
    (props.max === undefined || props.max === requestedScrub.max) &&
    props.getStepValue === undefined
  );
  const useDial =
    appearance === 'plain' &&
    hasExactScrubRange &&
    (rangePresentation === 'field' || props.stepperPlacement !== 'sides');
  const scrub = useDial ? undefined : requestedScrub;
  const range = useNumericRowRangeState(scrub, props.disabled, revealScrub);
  const scaleNoteId = useId();
  const scrubValue = requestedScrub?.value ?? props.value;
  const outOfScale = Boolean(
    requestedScrub &&
    scrubValue !== null &&
    scrubValue !== undefined &&
    (scrubValue < requestedScrub.min || scrubValue > requestedScrub.max)
  );
  const rangeControl = scrub ? (
    <NumericRangeScrub
      active={range.active}
      outOfScale={outOfScale}
      descriptionId={outOfScale ? scaleNoteId : undefined}
      disabled={props.disabled}
      label={label}
      onActiveChange={range.setActive}
      onCommitValue={props.onCommitValue}
      onPreviewValue={props.onPreviewValue}
      scrub={scrub}
      step={props.step}
      value={props.value}
      visible={range.visible}
    />
  ) : null;

  return (
    <div
      data-ui="shared.ui.compact-inspector.numeric-row"
      data-out-of-scale={outOfScale ? 'true' : undefined}
      data-appearance={appearance}
      data-range-visible={range.visible ? 'true' : 'false'}
      data-has-scrub={scrub ? 'true' : undefined}
      data-layout={inspector ? 'inline' : undefined}
      onPointerMove={scrub ? range.show : undefined}
      onPointerLeave={scrub ? range.hide : undefined}
      onFocusCapture={
        scrub
          ? (event) => {
              if (event.target instanceof HTMLInputElement && event.target.type === 'text')
                range.setTextFocused(true);
            }
          : undefined
      }
      onBlurCapture={
        scrub
          ? (event) => {
              if (event.target instanceof HTMLInputElement && event.target.type === 'text')
                range.setTextFocused(false);
            }
          : undefined
      }
      className={cx(
        'group/compact-numeric-row relative min-h-8 items-center gap-2',
        appearance === 'surface' && 'flex justify-between',
        appearance === 'plain' && 'grid grid-cols-[7.5rem_minmax(0,1fr)] py-0.5',
        className,
        inspector && 'sniptale-parameter-row'
      )}
    >
      {labelVisible ? <NumericRowLabel appearance={appearance} label={label} /> : null}
      {appearance === 'plain' ? (
        <div
          className={cx(
            'min-w-0 justify-self-end',
            inspector && 'sniptale-parameter-value',
            useDial && !inspector && 'w-full',
            !labelVisible && 'col-start-2'
          )}
        >
          {useDial && requestedScrub ? (
            <NumericDialField label={label} {...props} scrub={requestedScrub} />
          ) : (
            <NumericValueField
              label={label}
              {...props}
              stepperPlacement={props.stepperPlacement ?? (scrub ? 'none' : undefined)}
            />
          )}
        </div>
      ) : (
        <NumericValueField
          label={label}
          {...props}
          stepperPlacement={props.stepperPlacement ?? (scrub ? 'none' : undefined)}
        />
      )}
      {rangeControl}
      {outOfScale ? (
        <p id={scaleNoteId} className="sniptale-numeric-scale-note">
          {translate('shared.ui.numericOutsideSliderRange')}
        </p>
      ) : null}
    </div>
  );
}

function NumericDialField({
  scrub,
  ...props
}: NumericValueFieldProps & { scrub: CompactInspectorNumericScrub }) {
  const min = scrub.min;
  const max = scrub.max;
  const scrubStep = scrub.step ?? props.step ?? 1;
  const [preview, setPreview] = useState<number | null>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const interaction = useRef<{
    start: number | null;
    kind: 'pointer' | 'key';
    pointerId?: number | undefined;
    proposal?: number;
  } | null>(null);
  const cleanupPointer = useRef<(() => void) | null>(null);
  const ignoreInput = useRef(false);

  // Window listeners outlive the render that starts a drag.
  const callbacks = useRef(props);
  useLayoutEffect(() => {
    callbacks.current = props;
  });

  const releasePointerTracking = useCallback(() => {
    cleanupPointer.current?.();
    cleanupPointer.current = null;
    const pointerId = interaction.current?.pointerId;
    const input = rangeRef.current;
    if (pointerId !== undefined && input?.hasPointerCapture?.(pointerId)) {
      try {
        input.releasePointerCapture(pointerId);
      } catch {
        // Ignore if capture was already released by the browser.
      }
    }
  }, []);

  const finish = useCallback(() => {
    const current = interaction.current;
    releasePointerTracking();
    interaction.current = null;
    setPreview(null);
    if (!current || current.proposal === undefined) return;
    if (current.proposal !== current.start) callbacks.current.onCommitValue(current.proposal);
    else callbacks.current.onCancelValue?.(current.start);
  }, [releasePointerTracking]);

  const cancel = useCallback(
    (unmount = false) => {
      const current = interaction.current;
      releasePointerTracking();
      interaction.current = null;
      if (!current) return;
      if (!unmount) setPreview(null);
      // Native range input can continue while a canceled pointer is still held.
      ignoreInput.current = true;
      if (callbacks.current.onCancelValue) callbacks.current.onCancelValue(current.start);
      else if (current.start !== null) callbacks.current.onPreviewValue(current.start);
    },
    [releasePointerTracking]
  );

  const bindPointerTracking = (pointerId: number | undefined) => {
    cleanupPointer.current?.();
    const matchesPointer = (event: PointerEvent) =>
      pointerId === undefined || event.pointerId === undefined || event.pointerId === pointerId;
    const handlePointerUp = (event: PointerEvent) => {
      if (!matchesPointer(event)) return;
      finish();
    };
    const handlePointerCancel = (event: PointerEvent) => {
      if (!matchesPointer(event)) return;
      cancel();
    };
    const handleWindowBlur = () => {
      if (interaction.current?.kind === 'pointer') cancel();
    };
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (interaction.current?.kind !== 'pointer') return;
      if (
        event.key === 'Escape' ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z')
      ) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', handleWindowKeyDown, true);
    cleanupPointer.current = () => {
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleWindowKeyDown, true);
    };
  };

  useEffect(() => {
    if (!props.disabled) return;
    cancel();
    ignoreInput.current = false;
  }, [props.disabled, cancel]);

  useLayoutEffect(() => () => cancel(true), [cancel]);

  const displayValue = preview ?? props.value;
  const rangeValue = clampNumber(displayValue ?? min, min, max);
  const pct =
    displayValue === null || max <= min
      ? '0%'
      : `${clampNumber(((rangeValue - min) / (max - min)) * 100, 0, 100)}%`;
  const labelTemplate = translate('shared.ui.numericSliderLabel');
  const sliderLabel = (labelTemplate.includes('{field}') ? labelTemplate : '{field} range').replace(
    '{field}',
    props.label
  );
  const unitLabel = resolveCompactUnitLabel(props.unit ?? '');
  const valueText =
    displayValue === null
      ? undefined
      : [
          formatCompactEditNumber(displayValue === 0 ? 0 : displayValue, {
            precision: props.precision,
          }),
          unitLabel,
        ]
          .filter(Boolean)
          .join(unitLabel === '%' || unitLabel === '°' ? '' : ' ');

  const propose = (raw: number) => {
    if (ignoreInput.current) return;
    const snapped = snapRangeProposal(raw, min, max, scrubStep);
    const normalized = props.normalizeValue ? props.normalizeValue(snapped) : snapped;
    const next = normalized === 0 ? 0 : normalized;
    if (!interaction.current) {
      if (next !== props.value) props.onCommitValue(next);
      return;
    }
    if (interaction.current.proposal === next) return;
    interaction.current.proposal = next;
    setPreview(next);
    if (interaction.current.start !== null || props.onCancelValue) props.onPreviewValue(next);
  };

  return (
    <div
      data-ui="shared.ui.compact-inspector.numeric-dial"
      data-disabled={props.disabled ? 'true' : undefined}
      data-invalid={props.invalid ? 'true' : undefined}
      className="sniptale-inspector-numeric sniptale-numeric-dial"
      style={{ '--dial-pct': pct } as CSSProperties}
    >
      <input
        ref={rangeRef}
        type="range"
        className="sniptale-numeric-dial-range"
        min={min}
        max={max}
        // Native step sanitization must not round controlled values or off-step endpoints.
        step="any"
        value={rangeValue}
        aria-label={sliderLabel}
        aria-valuetext={valueText}
        disabled={props.disabled}
        onChange={(event) => propose(event.currentTarget.valueAsNumber)}
        onPointerDown={(event) => {
          if (event.button !== 0 || props.disabled) return;
          event.stopPropagation();
          if (interaction.current) {
            event.preventDefault();
            return;
          }
          ignoreInput.current = false;
          interaction.current = {
            start: props.value,
            kind: 'pointer',
            pointerId: event.pointerId,
          };
          if (event.pointerId !== undefined) {
            try {
              event.currentTarget.setPointerCapture?.(event.pointerId);
            } catch {
              // Synthetic pointer events in tests do not register active pointers.
            }
          }
          bindPointerTracking(event.pointerId);
        }}
        onPointerUp={(event) => {
          if (
            interaction.current?.kind !== 'pointer' ||
            (interaction.current.pointerId !== undefined &&
              event.pointerId !== undefined &&
              event.pointerId !== interaction.current.pointerId)
          ) {
            return;
          }
          event.stopPropagation();
          finish();
        }}
        onPointerCancel={(event) => {
          if (
            interaction.current?.kind !== 'pointer' ||
            (interaction.current.pointerId !== undefined &&
              event.pointerId !== undefined &&
              event.pointerId !== interaction.current.pointerId)
          ) {
            return;
          }
          event.stopPropagation();
          cancel();
        }}
        onLostPointerCapture={(event) => {
          const active = interaction.current;
          if (active?.kind !== 'pointer') return;
          if (active.pointerId === undefined || active.pointerId === event.pointerId) cancel();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && interaction.current) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          } else if (/^(Arrow|Page|Home$|End$)/u.test(event.key)) {
            if (!event.repeat) ignoreInput.current = false;
            if (ignoreInput.current) {
              event.preventDefault();
              return;
            }
            const current = interaction.current?.proposal ?? props.value ?? min;
            const next = rangeKeyboardValue(event, min, max, scrubStep, current);
            if (next === null) return;
            event.preventDefault();
            interaction.current ??= { start: props.value, kind: 'key' };
            propose(next);
          }
        }}
        onKeyUp={() => {
          if (interaction.current?.kind === 'key') finish();
        }}
        onBlur={() => {
          if (interaction.current?.kind === 'key') finish();
          else if (interaction.current) cancel();
        }}
      />
      <NumericValueField
        {...props}
        value={displayValue}
        stepperPlacement="none"
        className="sniptale-numeric-dial-field"
        onCommitValue={(next) => {
          if (
            interaction.current?.kind === 'pointer' &&
            interaction.current.proposal === undefined
          ) {
            // Clicking the slider can blur a dirty text field before the first slider input.
            interaction.current.start = next;
          } else {
            releasePointerTracking();
            interaction.current = null;
            setPreview(null);
          }
          props.onCommitValue(next);
        }}
      />
    </div>
  );
}

function useNumericRowRangeState(
  scrub: CompactInspectorNumericScrub | undefined,
  disabled: boolean | undefined,
  revealScrub: boolean
) {
  const [hot, setHot] = useState(false);
  const [active, setActive] = useState(false);
  const [textFocused, setTextFocused] = useState(false);
  const show = () => {
    if (!scrub || disabled) {
      return;
    }
    setHot(true);
  };
  const hide = () => {
    setHot(false);
  };

  return {
    active,
    hide,
    setActive,
    setTextFocused,
    show,
    visible: Boolean(scrub) && !disabled && (revealScrub || (!textFocused && (hot || active))),
  };
}

function NumericRowLabel({
  appearance,
  label,
}: {
  appearance: 'surface' | 'plain';
  label: string;
}) {
  const inspector = useInspectorLayout();
  if (inspector)
    return (
      <span className="sniptale-parameter-name sniptale-interface-label">
        <TextWithOverflowHint text={label} />
      </span>
    );
  return (
    <TextWithOverflowHint
      className={cx(
        'sniptale-interface-label',
        'min-w-0 truncate font-semibold text-[color:var(--sniptale-color-text-secondary)]',
        appearance === 'plain'
          ? 'text-[length:var(--sniptale-compact-font-size,11px)]'
          : 'flex-1 text-[length:var(--sniptale-compact-font-size,12px)]'
      )}
      text={label}
    />
  );
}
