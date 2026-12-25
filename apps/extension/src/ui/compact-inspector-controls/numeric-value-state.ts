import {
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  focusNextCompactInput,
  selectFieldOnEntry,
} from '@sniptale/ui/compact-inspector-controls/focus';
import {
  clampNumber,
  formatCompactEditNumber,
  parseCompactNumber,
  resolveCompactUnitLabel,
  type CompactInspectorUnit,
} from './shared';

interface NumericValueStateParams {
  onDraftValue?: ((value: number) => void) | undefined;
  enterBehavior?: 'next' | 'blur' | undefined;
  max?: number | undefined;
  min?: number | undefined;
  normalizeValue?: ((value: number) => number) | undefined;
  getStepValue?: ((value: number, direction: 1 | -1) => number) | undefined;
  onCommitValue: (value: number) => void;
  onPreviewValue: (value: number) => void;
  onCancelValue?: ((origin: number | null) => void) | undefined;
  precision?: number | undefined;
  step: number;
  unit: CompactInspectorUnit;
  value: number | null;
}

export function useNumericValueFieldState(params: NumericValueStateParams) {
  const draftState = useNumericDraftState(params);
  const actions = useNumericFieldActions({ ...params, draftState });
  const stepOrigin = useRef<{ value: number | null } | null>(null);
  const previewStep = (direction: 1 | -1, count = 1) => {
    stepOrigin.current ??= { value: params.value };
    applyNumericStep({
      ...params,
      direction,
      count,
      draftState,
      onPreviewValue: (value) => {
        if (stepOrigin.current?.value !== null) params.onPreviewValue(value);
      },
      onCommitValue: () => undefined,
    });
  };
  const finishStep = () => {
    const origin = stepOrigin.current;
    if (origin === null) return;
    if (draftState.stepValueRef.current === origin.value) {
      cancelStep();
      return;
    }
    stepOrigin.current = null;
    const commit =
      origin.value === null && params.onDraftValue ? params.onDraftValue : params.onCommitValue;
    commit(draftState.stepValueRef.current);
  };
  const cancelStep = () => {
    const origin = stepOrigin.current;
    stepOrigin.current = null;
    if (origin === null) return;
    draftState.stepValueRef.current = origin.value ?? 0;
    const nextDraft = formatCompactEditNumber(origin.value, { precision: params.precision });
    draftState.setDraft(nextDraft === draftState.editValue ? null : nextDraft);
    if (params.onCancelValue) params.onCancelValue(origin.value);
    else if (origin.value !== null) params.onPreviewValue(origin.value);
  };

  return {
    ...draftState,
    ...actions,
    draftValue: draftState.editing ? parseNumericDraft(draftState.draft, params.unit) : null,
    previewStep,
    finishStep,
    cancelStep,
  };
}

function useNumericDraftState({
  precision,
  unit,
  value,
}: Pick<NumericValueStateParams, 'precision' | 'unit' | 'value'>) {
  const displayValue = value === 0 ? 0 : value;
  const editValue = formatCompactEditNumber(displayValue, { precision });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const editingRef = useRef(false);
  const dirtyRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stepValueRef = useRef(displayValue ?? 0);
  const propKey = `${displayValue ?? 'mixed'}|${precision ?? 'auto'}|${unit}`;
  const syncedPropKeyRef = useRef(propKey);

  useEffect(() => {
    if (editing && dirtyRef.current) {
      syncedPropKeyRef.current = propKey;
      return;
    }
    if (syncedPropKeyRef.current === propKey) {
      return;
    }
    syncedPropKeyRef.current = propKey;
    stepValueRef.current = displayValue ?? 0;
    if (draft !== null) {
      setDraft(null);
    }
  }, [displayValue, draft, editing, propKey]);

  return {
    draft: draft ?? editValue,
    dirtyRef,
    editing,
    editingRef,
    editValue,
    appliedValue: displayValue ?? 0,
    inputRef,
    setDraft,
    setEditing,
    stepValueRef,
    unitLabel: resolveCompactUnitLabel(unit),
  };
}

type NumericDraftState = ReturnType<typeof useNumericDraftState>;

function useNumericFieldActions({
  onDraftValue,
  enterBehavior,
  draftState,
  max,
  min,
  normalizeValue,
  getStepValue,
  onCommitValue,
  onPreviewValue,
  precision,
  step,
  unit,
}: NumericValueStateParams & { draftState: NumericDraftState }) {
  const commitDraft = () => {
    commitNumericDraft({ draftState, max, min, normalizeValue, onCommitValue, precision, unit });
  };
  const applyStep = (direction: 1 | -1) => {
    applyNumericStep({
      direction,
      draftState,
      max,
      min,
      normalizeValue,
      getStepValue,
      onCommitValue,
      onPreviewValue,
      precision,
      step,
    });
  };
  const handleFocus = (event: FocusEvent<HTMLInputElement>, disabled: boolean) => {
    beginNumericEditing({ disabled, draftState, event });
  };
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = updateNumericDraft({
      draftState,
      event,
      max,
      min,
      precision,
      unit,
      normalizeValue: onDraftValue ? normalizeValue : undefined,
    });
    if (next !== undefined && onDraftValue) {
      onDraftValue(next);
    }
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    handleNumericKeyDown({ commitDraft, draftState, event, enterBehavior });
  };
  const handlePointerDown = (event: PointerEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };

  return { applyStep, commitDraft, handleChange, handleFocus, handleKeyDown, handlePointerDown };
}

function parseNumericDraft(value: string, unit: CompactInspectorUnit): number | null {
  return parseCompactNumber(value.replace(',', '.'), unit);
}

function commitNumericDraft({
  draftState,
  max,
  min,
  normalizeValue,
  onCommitValue,
  precision,
  unit,
}: Pick<
  NumericValueStateParams,
  'max' | 'min' | 'normalizeValue' | 'onCommitValue' | 'precision' | 'unit'
> & {
  draftState: NumericDraftState;
}) {
  if (!draftState.editingRef.current) {
    return;
  }
  if (!draftState.dirtyRef.current) {
    cancelNumericEditing(draftState);
    return;
  }
  const parsed = parseNumericDraft(draftState.draft, unit);
  draftState.dirtyRef.current = false;
  draftState.editingRef.current = false;
  if (parsed === null) {
    cancelNumericEditing(draftState);
    return;
  }
  const clamped = clampNumber(normalizeValue?.(parsed) ?? parsed, min, max);
  const next = clamped === 0 ? 0 : clamped;
  draftState.stepValueRef.current = next;
  draftState.setEditing(false);
  const nextDraft = formatCompactEditNumber(next, { precision });
  draftState.setDraft(nextDraft === draftState.editValue ? null : nextDraft);
  onCommitValue(next);
}

function applyNumericStep({
  direction,
  count = 1,
  draftState,
  max,
  min,
  normalizeValue,
  getStepValue,
  onCommitValue,
  onPreviewValue,
  precision,
  step,
}: Pick<
  NumericValueStateParams,
  | 'max'
  | 'min'
  | 'normalizeValue'
  | 'getStepValue'
  | 'onCommitValue'
  | 'onPreviewValue'
  | 'precision'
  | 'step'
> & {
  direction: 1 | -1;
  count?: number;
  draftState: NumericDraftState;
}) {
  draftState.dirtyRef.current = false;
  let next = draftState.stepValueRef.current;
  // Only custom boundaries and normalization need intermediate steps.
  const stride = getStepValue || normalizeValue ? 1 : count;
  for (let i = 0; i < count; i += stride) {
    const stepped = getStepValue
      ? getStepValue(next, direction)
      : Number((next + step * direction * stride).toPrecision(15));
    const clamped = clampNumber(normalizeValue?.(stepped) ?? stepped, min, max);
    if (clamped === next) break;
    next = clamped === 0 ? 0 : clamped;
  }
  draftState.stepValueRef.current = next;
  draftState.setEditing(draftState.editingRef.current);
  const nextDraft = formatCompactEditNumber(next, { precision });
  draftState.setDraft(nextDraft === draftState.editValue ? null : nextDraft);
  onPreviewValue(next);
  onCommitValue(next);
}

function updateNumericDraft({
  draftState,
  event,
  max,
  min,
  normalizeValue,
  precision,
  unit,
}: Pick<NumericValueStateParams, 'max' | 'min' | 'normalizeValue' | 'precision' | 'unit'> & {
  draftState: NumericDraftState;
  event: ChangeEvent<HTMLInputElement>;
}) {
  draftState.dirtyRef.current = true;
  const nextDraft = event.currentTarget.value;
  if (!draftState.editingRef.current) {
    draftState.editingRef.current = true;
    draftState.setEditing(true);
  }
  const parsed = parseNumericDraft(nextDraft, unit);
  if (parsed === null) {
    draftState.setDraft(nextDraft);
    return;
  }
  const next = clampNumber(normalizeValue?.(parsed) ?? parsed, min, max);
  draftState.stepValueRef.current = next === 0 ? 0 : next;
  draftState.setDraft(resolveVisibleNumericDraft({ draftState, next, nextDraft, precision, unit }));
  return draftState.stepValueRef.current;
}

function beginNumericEditing({
  disabled,
  draftState,
  event,
}: {
  disabled: boolean;
  draftState: NumericDraftState;
  event: FocusEvent<HTMLInputElement>;
}) {
  if (disabled || draftState.editingRef.current) {
    return;
  }
  draftState.dirtyRef.current = false;
  draftState.editingRef.current = true;
  draftState.setEditing(true);
  draftState.setDraft(null);
  selectFieldOnEntry(event.currentTarget);
}

function cancelNumericEditing(draftState: NumericDraftState) {
  draftState.dirtyRef.current = false;
  draftState.stepValueRef.current = draftState.appliedValue;
  draftState.editingRef.current = false;
  draftState.setEditing(false);
  draftState.setDraft(null);
}

function handleNumericKeyDown({
  enterBehavior,
  commitDraft,
  draftState,
  event,
}: {
  enterBehavior: NumericValueStateParams['enterBehavior'];
  commitDraft: () => void;
  draftState: NumericDraftState;
  event: KeyboardEvent<HTMLInputElement>;
}) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commitDraft();
    if (enterBehavior === 'blur') event.currentTarget.blur();
    else focusNextCompactInput(event.currentTarget);
  } else if (event.key === 'Escape' && draftState.editingRef.current) {
    event.preventDefault();
    cancelNumericEditing(draftState);
  }
}

function resolveVisibleNumericDraft({
  draftState,
  next,
  nextDraft,
  precision,
  unit,
}: Pick<NumericValueStateParams, 'precision' | 'unit'> & {
  draftState: NumericDraftState;
  next: number;
  nextDraft: string;
}) {
  const trimmedDraft = nextDraft.trim();
  const hasExplicitUnit =
    (unit && trimmedDraft.endsWith(unit)) ||
    (draftState.unitLabel && trimmedDraft.endsWith(draftState.unitLabel));
  return hasExplicitUnit ? formatCompactEditNumber(next, { precision }) : nextDraft;
}
