import {
  useState,
  useRef,
  type ReactNode,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { clampNumber, cx, type CompactInspectorNumericScrub } from './shared';
import { translate } from '../../platform/i18n';

const NUMERIC_ROW_RANGE_INLINE_INSET = 'calc(0.75rem + var(--sniptale-range-thumb-size) / 2)';
const NUMERIC_ROW_RANGE_THUMB_OUTSET = 'calc(var(--sniptale-range-thumb-size) / -2)';
const NUMERIC_ROW_RANGE_FILL_COLOR =
  'var(--sniptale-range-fill-color, color-mix(in srgb, var(--sniptale-color-accent) 88%, white 12%))';
const NUMERIC_ROW_RANGE_TRACK_BACKGROUND = [
  'linear-gradient(90deg,',
  `${NUMERIC_ROW_RANGE_FILL_COLOR} 0,`,
  `${NUMERIC_ROW_RANGE_FILL_COLOR} var(--sniptale-range-fill-ratio),`,
  [
    'color-mix(in srgb, var(--sniptale-color-border-subtle) 76%,',
    'var(--sniptale-color-surface-canvas) 24%) var(--sniptale-range-fill-ratio),',
  ].join(' '),
  [
    'color-mix(in srgb, var(--sniptale-color-border-subtle) 76%,',
    'var(--sniptale-color-surface-canvas) 24%) 100%)',
  ].join(' '),
].join(' ');

interface NumericRangeScrubProps {
  active: boolean;
  outOfScale?: boolean | undefined;
  descriptionId?: string | undefined;
  disabled?: boolean | undefined;
  label: string;
  onActiveChange: (active: boolean) => void;
  onCommitValue: (value: number) => void;
  onPreviewValue: (value: number) => void;
  scrub: CompactInspectorNumericScrub;
  step?: number | undefined;
  value: number | null;
  visible: boolean;
}

type NumericRangeFocus = 'none' | 'pointer' | 'keyboard';

export function NumericRangeScrub(props: NumericRangeScrubProps) {
  return props.disabled ? null : <EnabledNumericRangeScrub {...props} />;
}

function EnabledNumericRangeScrub(props: NumericRangeScrubProps) {
  const [focus, setFocus] = useState<NumericRangeFocus>('none');
  const state = getNumericRangeScrubState(props);
  const visible = props.visible || props.active || focus === 'keyboard';

  return (
    <NumericRangeScrubShell
      visible={visible}
      focused={focus !== 'none'}
      rangeRatio={props.outOfScale ? 0 : state.rangeRatio}
    >
      <NumericRangeTrack />
      <NumericRangeInput
        label={props.label}
        valueText={props.value === null ? undefined : String(props.value)}
        descriptionId={props.descriptionId}
        outOfScale={props.outOfScale}
        onFocusChange={setFocus}
        onActiveChange={props.onActiveChange}
        onCommitValue={props.onCommitValue}
        onPreviewValue={props.onPreviewValue}
        readValue={state.readValue}
        rangeMax={state.rangeMax}
        rangeMin={state.rangeMin}
        rangeRatio={props.outOfScale ? 0 : state.rangeRatio}
        rangeStep={state.rangeStep}
        rangeValue={state.rangeValue}
        visible={visible}
      />
    </NumericRangeScrubShell>
  );
}

function getNumericRangeScrubState(props: NumericRangeScrubProps) {
  const rangeValue = clampNumber(
    props.scrub.value ?? props.value ?? props.scrub.min,
    props.scrub.min,
    props.scrub.max
  );
  const rangeMin = props.scrub.min;
  const rangeMax = props.scrub.max;
  const rangeStep = props.scrub.step ?? props.step ?? 1;
  const range = rangeMax - rangeMin;
  const rangeRatio = range > 0 ? ((rangeValue - rangeMin) / range) * 100 : 0;
  const readValue = (value: number) => {
    const scrubValue = snapRangeProposal(value, rangeMin, rangeMax, rangeStep);
    return props.scrub.toValue ? props.scrub.toValue(scrubValue) : scrubValue;
  };
  return { rangeMax, rangeMin, rangeRatio, rangeStep, rangeValue, readValue };
}

function NumericRangeScrubShell({
  children,
  rangeRatio,
  visible,
  focused,
}: {
  children: ReactNode;
  rangeRatio: number;
  visible: boolean;
  focused: boolean;
}) {
  return (
    <div
      data-ui="shared.ui.compact-inspector.numeric-range-scrub"
      aria-hidden={visible || focused ? undefined : true}
      className={cx(
        'pointer-events-none absolute transition-opacity',
        visible ? 'opacity-100' : 'opacity-0'
      )}
      style={getRangeShellStyle(rangeRatio)}
    >
      {children}
    </div>
  );
}

function NumericRangeTrack() {
  return (
    <span
      data-ui="shared.ui.compact-inspector.numeric-range-track"
      className="absolute left-0 right-0 rounded-full"
      style={{
        height: 'var(--sniptale-range-track-height)',
        top: 'calc(var(--sniptale-range-track-height) / -2)',
        background: NUMERIC_ROW_RANGE_TRACK_BACKGROUND,
      }}
    />
  );
}

function NumericRangeInput(props: {
  valueText: string | undefined;
  descriptionId?: string | undefined;
  outOfScale?: boolean | undefined;
  onFocusChange: (focus: NumericRangeFocus) => void;
  label: string;
  onActiveChange: (active: boolean) => void;
  onCommitValue: (value: number) => void;
  onPreviewValue: (value: number) => void;
  rangeMax: number;
  rangeMin: number;
  rangeRatio: number;
  rangeStep: number;
  rangeValue: number;
  readValue: (value: number) => number;
  visible: boolean;
}) {
  const pointerFocus = useRef(false);
  const pendingValue = useRef<number | null>(null);
  const labelTemplate = translate('shared.ui.numericSliderLabel');
  const label = labelTemplate.includes('{field}') ? labelTemplate : '{field} range';
  const preview = (value: number) => {
    pendingValue.current = props.readValue(value);
    props.onPreviewValue(pendingValue.current);
  };
  const handleRangeCommit = () => {
    if (pendingValue.current === null) return;
    const value = pendingValue.current;
    pendingValue.current = null;
    props.onCommitValue(value);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    props.onFocusChange('keyboard');
    const value = rangeKeyboardValue(event, props.rangeMin, props.rangeMax, props.rangeStep);
    if (value === null) return;
    event.preventDefault();
    preview(value);
  };

  return (
    <input
      aria-label={label.replace('{field}', props.label)}
      aria-valuetext={props.valueText}
      aria-describedby={props.descriptionId}
      data-out-of-scale={props.outOfScale ? 'true' : undefined}
      type="range"
      min={props.rangeMin}
      max={props.rangeMax}
      // Native step sanitization must not round controlled values derived from coupled fields.
      step="any"
      disabled={props.rangeMax <= props.rangeMin}
      value={props.rangeValue}
      onFocus={() => props.onFocusChange(pointerFocus.current ? 'pointer' : 'keyboard')}
      onKeyDown={handleKeyDown}
      onChange={(event) => preview(event.currentTarget.valueAsNumber)}
      onPointerDown={(event) => {
        pointerFocus.current = true;
        props.onFocusChange(
          event.currentTarget.ownerDocument.activeElement === event.currentTarget
            ? 'pointer'
            : 'none'
        );
        handlePointerActiveChange(event, props.onActiveChange, true);
      }}
      onPointerUp={(event) => {
        handlePointerActiveChange(event, props.onActiveChange, false);
        handleRangeCommit();
      }}
      onPointerCancel={(event) => {
        handlePointerActiveChange(event, props.onActiveChange, false);
        handleRangeCommit();
      }}
      onKeyUp={handleRangeCommit}
      onBlur={() => {
        pointerFocus.current = false;
        props.onFocusChange('none');
        handleRangeCommit();
        props.onActiveChange(false);
      }}
      tabIndex={props.visible ? 0 : -1}
      className={cx(
        'sniptale-range sniptale-range--edge absolute',
        props.visible ? 'pointer-events-auto' : 'pointer-events-none'
      )}
      style={getRangeInputStyle(props.rangeRatio)}
    />
  );
}

/** Snap user proposals only; derived controlled values and exact interval endpoints stay intact. */
export function snapRangeProposal(value: number, min: number, max: number, step: number): number {
  const bounded = clampNumber(value, min, max);
  if (bounded === min || bounded === max || !(step > 0) || !Number.isFinite(step)) return bounded;
  const snapped = min + Math.round((bounded - min) / step) * step;
  return clampNumber(Number(snapped.toPrecision(15)), min, max);
}

function rangeKeyboardValue(
  event: KeyboardEvent<HTMLInputElement>,
  min: number,
  max: number,
  step: number,
  currentValue = Number(event.currentTarget.value)
): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  if (event.key === 'Home') return min;
  if (event.key === 'End') return max;
  let delta: number;
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      delta = 1;
      break;
    case 'ArrowLeft':
    case 'ArrowDown':
      delta = -1;
      break;
    case 'PageUp':
      delta = 10;
      break;
    case 'PageDown':
      delta = -10;
      break;
    default:
      return null;
  }
  const position = (currentValue - min) / step;
  const tick = delta > 0 ? Math.floor(position + 1e-10) : Math.ceil(position - 1e-10);
  return snapRangeProposal(min + (tick + delta) * step, min, max, step);
}

function handleRangeInteractionKeyDown<T extends { proposal?: number; kind: 'pointer' | 'key' }>(
  event: KeyboardEvent<HTMLInputElement>,
  options: {
    interaction: { current: T | null };
    ignoreInput: { current: boolean };
    min: number;
    max: number;
    step: number;
    currentValue: number;
    enabled?: boolean;
    createInteraction: () => T;
    propose: (value: number) => void;
    cancel: () => void;
  }
): void {
  if (event.key === 'Escape' && options.interaction.current) {
    event.preventDefault();
    event.stopPropagation();
    options.cancel();
  } else if (/^(Arrow|Page|Home$|End$)/u.test(event.key)) {
    if (!event.repeat) options.ignoreInput.current = false;
    if (options.ignoreInput.current) {
      event.preventDefault();
      return;
    }
    if (options.enabled === false) return;
    const current = options.interaction.current?.proposal ?? options.currentValue;
    const next = rangeKeyboardValue(event, options.min, options.max, options.step, current);
    if (next === null) return;
    event.preventDefault();
    options.interaction.current ??= options.createInteraction();
    options.propose(next);
  }
}

export function createRangeKeyboardHandlers<
  T extends { proposal?: number; kind: 'pointer' | 'key' },
>(options: {
  interaction: { current: T | null };
  ignoreInput: { current: boolean };
  min: number;
  max: number;
  step: number;
  currentValue: number;
  enabled?: boolean;
  createInteraction: () => T;
  propose: (value: number) => void;
  finish: () => void;
  cancel: () => void;
  cancelOnBlur?: boolean;
}) {
  return {
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) =>
      handleRangeInteractionKeyDown(event, options),
    onKeyUp: () => {
      if (options.interaction.current?.kind === 'key') options.finish();
    },
    onBlur: () => {
      if (options.interaction.current?.kind === 'key') options.finish();
      else if (options.cancelOnBlur ?? Boolean(options.interaction.current)) options.cancel();
      else options.interaction.current = null;
    },
  };
}

function handlePointerActiveChange(
  event: PointerEvent<HTMLInputElement>,
  onActiveChange: (active: boolean) => void,
  active: boolean
) {
  event.stopPropagation();
  onActiveChange(active);
}

function getRangeShellStyle(rangeRatio: number): CSSProperties {
  return {
    bottom: 'var(--sniptale-inspector-range-bottom, -1px)',
    left: NUMERIC_ROW_RANGE_INLINE_INSET,
    right: NUMERIC_ROW_RANGE_INLINE_INSET,
    '--sniptale-range-fill-ratio': `${rangeRatio}%`,
    '--sniptale-range-track-height': 'var(--sniptale-inspector-range-track-height, 4px)',
    '--sniptale-range-thumb-size': 'var(--sniptale-inspector-range-thumb-size, 16px)',
  } as CSSProperties;
}

function getRangeInputStyle(rangeRatio: number): CSSProperties {
  return {
    left: NUMERIC_ROW_RANGE_THUMB_OUTSET,
    right: NUMERIC_ROW_RANGE_THUMB_OUTSET,
    top: NUMERIC_ROW_RANGE_THUMB_OUTSET,
    width: 'auto',
    '--sniptale-range-fill-ratio': `${rangeRatio}%`,
    '--sniptale-range-shell-height': 'var(--sniptale-range-thumb-size)',
    '--sniptale-range-track-height': 'var(--sniptale-inspector-range-track-height, 4px)',
    '--sniptale-range-thumb-size': 'var(--sniptale-inspector-range-thumb-size, 16px)',
  } as CSSProperties;
}
