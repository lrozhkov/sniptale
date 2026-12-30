import { createContext, useContext, useEffect, useRef, useState, type ComponentProps } from 'react';
import { NumericRow } from './numeric';
import type { CompactInspectorUnit } from './shared';

/** Opt-in boundary allowing idle Escape keys to bubble past numeric rows to an enclosing drawer. */
export const PreviewNumericIdleEscapeContext = createContext(false);

/** Numeric gestures remain local until release or accepted text input. */
export function DraftNumericRow(props: {
  label: string;
  /** A relative command consumes the delta once and returns to the supplied origin. */
  relative?: boolean;
  unit?: CompactInspectorUnit;
  value: number;
  min: number;
  max: number;
  step: number;
  precision?: number;
  enterBehavior?: ComponentProps<typeof NumericRow>['enterBehavior'];
  stepperPlacement?: ComponentProps<typeof NumericRow>['stepperPlacement'];
  rangePresentation?: ComponentProps<typeof NumericRow>['rangePresentation'];
  /** Opt in to a contextual range for continuously adjustable values. */
  scrubEnabled?: boolean;
  scrubStep?: number;
  scrubMax?: number;
  scrubMin?: number;
  disabled?: boolean;
  onChange(value: number): void;
}) {
  return <PreviewNumericRow {...props} />;
}

/** Numeric preview gestures share cancellation and commit ownership across effect inspectors. */
export function PreviewNumericRow(
  props: ComponentProps<typeof DraftNumericRow> & {
    onPreview?(value: number | null): void;
    title?: string;
    /** Optional external visual draft, separate from the supplied value. */
    previewValue?: number | undefined;
  }
) {
  const allowIdleEscape = useContext(PreviewNumericIdleEscapeContext);
  const displayed = props.previewValue ?? props.value;
  const [draft, setDraft] = useState(displayed);
  const cancelled = useRef(false);
  const initial = useRef<number | null>(null);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (last.current !== props.value) last.current = null;
  }, [props.value]);
  useEffect(() => setDraft(displayed), [displayed]);
  const cancel = () => {
    cancelled.current = true;
    initial.current = null;
    setDraft(props.value);
    props.onPreview?.(null);
  };
  return (
    <div
      title={props.title}
      onPointerDownCapture={() => {
        cancelled.current = false;
        initial.current = props.value;
      }}
      onPointerCancelCapture={cancel}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') {
          if (!allowIdleEscape || initial.current !== null) {
            cancel();
            event.preventDefault();
          }
        } else cancelled.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (!allowIdleEscape || event.defaultPrevented))
          event.stopPropagation();
      }}
    >
      <NumericRow
        appearance="plain"
        className="w-full"
        label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        enterBehavior={props.enterBehavior}
        stepperPlacement={props.stepperPlacement}
        rangePresentation={props.rangePresentation}
        precision={props.precision}
        unit={props.unit}
        value={draft}
        disabled={props.disabled}
        scrub={
          props.scrubEnabled || props.rangePresentation === 'field'
            ? {
                min: props.scrubMin ?? props.min,
                max: props.scrubMax ?? props.max,
                step: props.scrubStep ?? props.step,
              }
            : undefined
        }
        onPreviewValue={(value) => {
          if (!cancelled.current) {
            initial.current ??= props.value;
            setDraft(value);
            props.onPreview?.(value);
          }
        }}
        onCancelValue={cancel}
        onCommitValue={(value) => {
          if (cancelled.current) return;
          const baseline = initial.current ?? props.value;
          initial.current = null;
          setDraft(props.relative ? props.value : value);
          props.onPreview?.(null);
          // An echoed preview is not authored; compare with the captured gesture origin.
          if (value === baseline || value === last.current) return;
          last.current = props.relative ? null : value;
          props.onChange(value);
        }}
      />
    </div>
  );
}
