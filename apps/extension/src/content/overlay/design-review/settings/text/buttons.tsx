import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import { Field } from '../field-shell';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from 'lucide-react';
import { Bold, Italic, Strikethrough, Underline } from 'lucide-react';
import type { ReactNode } from 'react';
import { translate } from '../../../../../platform/i18n';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { propertyDefaultValue, propertyModified, propertyValue } from '../../value-editing/values';
import { hasTextDecorationLine, toggleTextDecorationLine } from './decoration';

function SegmentToggleButton(props: {
  active: boolean;
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-segment-face=""
      aria-label={props.label}
      aria-pressed={props.active}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

function resetTextModeValues(actions: DesignReviewActions) {
  actions.resetValue('font-weight');
  actions.resetValue('font-style');
  actions.resetValue('text-decoration');
}

export function TextModeButtons(props: {
  actions: DesignReviewActions;
  disabled: boolean;
  state: DesignReviewViewState;
}) {
  const model = useTextModeButtonModel(props.state);
  const label = translate('content.designReview.textStyleGroup');

  return (
    <Field
      label={label}
      modified={model.modified}
      onReset={props.disabled ? undefined : () => resetTextModeValues(props.actions)}
    >
      <div className="sniptale-property-choice">
        <div
          role="group"
          aria-label={label}
          data-ui="content.design-review.text-style-toggles"
          data-property-segments=""
          data-icon-only="true"
          className="sniptale-property-segments sniptale-framed-segments"
          style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
        >
          <FontWeightButton
            actions={props.actions}
            boldActive={model.boldActive}
            defaultFontWeight={model.defaultFontWeight}
            disabled={props.disabled}
          />
          <FontStyleToggle
            actions={props.actions}
            defaultFontStyle={model.defaultFontStyle}
            disabled={props.disabled}
            fontStyle={model.fontStyle}
          />
          <DecorationButtons
            actions={props.actions}
            decoration={model.decoration}
            disabled={props.disabled}
          />
        </div>
      </div>
    </Field>
  );
}

function useTextModeButtonModel(state: DesignReviewViewState) {
  const fontWeight = propertyValue(state, 'font-weight');
  const fontStyle = propertyValue(state, 'font-style');
  const decoration = propertyValue(state, 'text-decoration');
  const defaultFontWeight = propertyDefaultValue(state, 'font-weight');
  const defaultFontStyle = propertyDefaultValue(state, 'font-style');
  const boldActive = fontWeight === '700' || fontWeight === 'bold';
  const modified =
    propertyModified(state, 'font-weight') ||
    propertyModified(state, 'font-style') ||
    propertyModified(state, 'text-decoration');

  return { boldActive, decoration, defaultFontStyle, defaultFontWeight, fontStyle, modified };
}

function FontWeightButton(props: {
  actions: DesignReviewActions;
  boldActive: boolean;
  defaultFontWeight: string;
  disabled: boolean;
}) {
  return (
    <SegmentToggleButton
      active={props.boldActive}
      disabled={props.disabled}
      label={translate('content.designReview.fontWeight')}
      onClick={() =>
        props.actions.updateValue(
          'font-weight',
          props.boldActive ? props.defaultFontWeight || '400' : 'bold'
        )
      }
    >
      <Bold size={15} />
    </SegmentToggleButton>
  );
}

function FontStyleToggle(props: {
  actions: DesignReviewActions;
  defaultFontStyle: string;
  disabled: boolean;
  fontStyle: string;
}) {
  return (
    <SegmentToggleButton
      active={props.fontStyle === 'italic'}
      disabled={props.disabled}
      label={translate('content.designReview.fontStyle')}
      onClick={() =>
        props.actions.updateValue(
          'font-style',
          props.fontStyle === 'italic' ? props.defaultFontStyle || 'normal' : 'italic'
        )
      }
    >
      <Italic size={15} />
    </SegmentToggleButton>
  );
}

function DecorationButtons(props: {
  actions: DesignReviewActions;
  decoration: string;
  disabled: boolean;
}) {
  return (
    <>
      <DecorationButton
        decoration={props.decoration}
        disabled={props.disabled}
        label={translate('content.designReview.optionUnderline')}
        line="underline"
        onToggle={(nextValue) => props.actions.updateValue('text-decoration', nextValue)}
      >
        <Underline size={15} />
      </DecorationButton>
      <DecorationButton
        decoration={props.decoration}
        disabled={props.disabled}
        label={translate('content.designReview.optionLineThrough')}
        line="line-through"
        onToggle={(nextValue) => props.actions.updateValue('text-decoration', nextValue)}
      >
        <Strikethrough size={15} />
      </DecorationButton>
    </>
  );
}

function DecorationButton(props: {
  children: ReactNode;
  decoration: string;
  disabled: boolean;
  label: string;
  line: 'line-through' | 'underline';
  onToggle: (nextValue: string) => void;
}) {
  return (
    <SegmentToggleButton
      active={hasTextDecorationLine(props.decoration, props.line)}
      disabled={props.disabled}
      label={props.label}
      onClick={() => props.onToggle(toggleTextDecorationLine(props.decoration, props.line))}
    >
      {props.children}
    </SegmentToggleButton>
  );
}

function getTextAlignOptions(disabled: boolean) {
  return [
    {
      disabled,
      icon: <AlignLeft size={15} />,
      label: translate('content.designReview.optionLeft'),
      value: 'left',
    },
    {
      disabled,
      icon: <AlignCenter size={15} />,
      label: translate('content.designReview.optionCenter'),
      value: 'center',
    },
    {
      disabled,
      icon: <AlignRight size={15} />,
      label: translate('content.designReview.optionRight'),
      value: 'right',
    },
    {
      disabled,
      icon: <AlignJustify size={15} />,
      label: translate('content.designReview.optionJustify'),
      value: 'justify',
    },
  ];
}

export function TextAlignButtons(props: {
  actions: DesignReviewActions;
  disabled: boolean;
  state: DesignReviewViewState;
}) {
  const value = propertyValue(props.state, 'text-align');
  const defaultValue = propertyDefaultValue(props.state, 'text-align');
  const modified = propertyModified(props.state, 'text-align');
  const label = translate('content.designReview.textAlign');

  return (
    <Field
      label={label}
      modified={modified}
      onReset={props.disabled ? undefined : () => props.actions.resetValue('text-align')}
    >
      <CompactSegmentedSelector
        ariaLabel={label}
        columns={4}
        options={getTextAlignOptions(props.disabled)}
        value={value}
        onChange={(nextValue) =>
          props.actions.updateValue(
            'text-align',
            value === nextValue ? defaultValue || '' : nextValue
          )
        }
      />
    </Field>
  );
}
