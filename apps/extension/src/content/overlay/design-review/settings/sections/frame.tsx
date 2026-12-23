import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { NumberInput } from '@sniptale/ui/number-input';
import { COMPACT_INLINE_VALUE_INPUT_CLASS_NAME } from '../../../../../ui/compact-inspector-controls/interactive-control-style';
import { cx, focusTextInputAtEnd } from '../../../../../ui/compact-inspector-controls/shared';
import { NumericStepper } from '../../../../../ui/compact-inspector-controls/stepper';
import { translate } from '../../../../../platform/i18n';
import { Field } from '../field-shell';
import { NumericField, useNumericTargetBinding } from '../numeric-field';
import { LinkedSideFields, SIDE_ORDER, createSideProperty } from '../side-fields';
import { fieldState } from '../helpers';
import { normalizeZIndexValue, stepZIndexValue } from '../tools-model';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';

type SectionProps = {
  actions: DesignReviewActions;
  disabled: boolean;
  state: DesignReviewViewState;
};

export function BoxSection({ actions, disabled, state }: SectionProps) {
  return (
    <div className="sniptale-parameter-stack" data-ui="content.design-review.settings-layout">
      <FrameSizeFields actions={actions} disabled={disabled} state={state} />
      <LinkedSideFields
        disabled={disabled}
        label={translate('content.designReview.margin')}
        properties={SIDE_ORDER.map((side) => createSideProperty('margin', side))}
        state={state}
        onChange={actions.updateValue}
        onChangeMany={actions.updateValues}
        onLinkedChange={actions.setSideFieldLinked}
      />
      <LinkedSideFields
        disabled={disabled}
        label={translate('content.designReview.padding')}
        properties={SIDE_ORDER.map((side) => createSideProperty('padding', side))}
        state={state}
        onChange={actions.updateValue}
        onChangeMany={actions.updateValues}
        onLinkedChange={actions.setSideFieldLinked}
      />
      <ZIndexField actions={actions} disabled={disabled} state={state} />
    </div>
  );
}

function ZIndexField({ actions, disabled, state }: SectionProps) {
  const field = fieldState(state, actions, 'z-index');
  const label = translate('content.designReview.zIndex');
  const autoLabel = translate('content.designReview.zIndexAuto');
  const committed = normalizeZIndexValue(field.value, autoLabel) ?? 'auto';
  const display = committed === 'auto' ? '' : committed;
  const [draft, setDraftState] = useState(display);
  const draftRef = useRef(display);
  const setDraft = useCallback((value: string) => {
    draftRef.current = value;
    setDraftState(value);
  }, []);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastCommittedRef = useRef(committed);
  const cancellingRef = useRef(false);
  const binding = useNumericTargetBinding(state.selection?.element);

  useLayoutEffect(() => {
    setDraft(display);
    lastCommittedRef.current = committed;
    cancellingRef.current = false;
  }, [display, committed, state.selection?.element, setDraft]);

  const commit = (raw: string) => {
    if (!binding.isCurrent() || disabled) return;
    const next = normalizeZIndexValue(raw, autoLabel);
    if (next === null) {
      setDraft(display);
      return;
    }
    setDraft(next === 'auto' ? '' : next);
    if (next === lastCommittedRef.current) return;
    lastCommittedRef.current = next;
    actions.updateValue('z-index', next);
  };

  const step = (dir: -1 | 1) => {
    if (!binding.isCurrent() || disabled) return;
    const next = stepZIndexValue(
      normalizeZIndexValue(draftRef.current, autoLabel) ?? lastCommittedRef.current,
      dir
    );
    setDraft(next);
    if (next === lastCommittedRef.current) return;
    lastCommittedRef.current = next;
    actions.updateValue('z-index', next);
  };

  return (
    <Field {...field} label={label}>
      <div className="flex min-w-0 items-center gap-1.5" data-ui="content.design-review.z-index">
        <div
          data-ui="shared.ui.compact-inspector.numeric-value-field"
          data-stepper-placement="sides"
          data-stepper-density="compact"
          className={cx(
            'group/compact-numeric relative flex min-w-0 flex-1 items-center gap-0',
            'sniptale-numeric-value sniptale-framed-stepper',
            disabled && 'cursor-not-allowed opacity-55'
          )}
          onPointerDown={(event) => {
            if (
              event.button !== 0 ||
              disabled ||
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
              aria-label={label}
              title={translate('content.designReview.zIndexHint')}
              className={cx(COMPACT_INLINE_VALUE_INPUT_CLASS_NAME, 'tabular-nums')}
              disabled={disabled}
              inputMode="numeric"
              placeholder="—"
              size={Math.max(1, (draft || autoLabel).length)}
              type="text"
              value={draft}
              onNumericStep={step}
              onFocus={() => {
                cancellingRef.current = false;
              }}
              onChange={(event) => {
                cancellingRef.current = false;
                setDraft(event.currentTarget.value);
              }}
              onBlur={(event) => {
                if (cancellingRef.current) {
                  cancellingRef.current = false;
                  return;
                }
                commit(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commit(event.currentTarget.value);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  cancellingRef.current = true;
                  setDraft(display);
                  event.currentTarget.blur();
                }
              }}
            />
          </span>
          <NumericStepper
            key={binding.key}
            disabled={disabled}
            label={label}
            labels={{
              decrease: translate('content.designReview.zIndexDecrement'),
              increase: translate('content.designReview.zIndexIncrement'),
            }}
            onStep={step}
          />
        </div>
        <button
          type="button"
          aria-pressed={committed === 'auto'}
          data-ui="content.design-review.z-index-auto"
          className="sniptale-design-review-z-index-auto"
          disabled={disabled}
          onClick={() => commit('auto')}
        >
          {autoLabel}
        </button>
      </div>
    </Field>
  );
}

function FrameSizeFields({ actions, disabled, state }: SectionProps) {
  return (
    <div
      className="sniptale-design-review-pair"
      data-stepper-density="paired"
      data-ui="content.design-review.frame-size"
    >
      <NumericField
        stacked
        disabled={disabled}
        label={translate('content.designReview.width')}
        target={state.selection?.element}
        {...fieldState(state, actions, 'width')}
        onChange={(value) => actions.updateValue('width', value)}
      />
      <NumericField
        stacked
        disabled={disabled}
        label={translate('content.designReview.height')}
        target={state.selection?.element}
        {...fieldState(state, actions, 'height')}
        onChange={(value) => actions.updateValue('height', value)}
      />
    </div>
  );
}
