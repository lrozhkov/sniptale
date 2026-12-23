import { useState } from 'react';
import { InspectorDisclosureView } from '../../../../../ui/compact-inspector-controls/disclosure';
import { translate } from '../../../../../platform/i18n';
import { ColorField } from '../choice-fields';
import { NumericField } from '../numeric-field';
import { fieldState } from '../helpers';
import { TextAlignButtons, TextModeButtons } from '../text/buttons';
import { getFontFamilyOptions } from '../text/options';
import { normalizeTypographyCssMetric, stepTypographyCssMetric } from '../text/metrics';
import { TextSelectField } from '../text/select-field';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';

type SectionProps = {
  actions: DesignReviewActions;
  disabled: boolean;
  state: DesignReviewViewState;
  compact?: boolean | undefined;
};

const FONT_WEIGHT_PRESETS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

function getFontWeightOptions(currentValue: string) {
  return Array.from(new Set([currentValue, ...FONT_WEIGHT_PRESETS]))
    .filter(Boolean)
    .map((value) => ({ label: value, value }));
}

export function TextSection({ actions, disabled, state, compact }: SectionProps) {
  const change = actions.updateValue;
  const [moreOpen, setMoreOpen] = useState(false);

  if (compact)
    return (
      <div className="sniptale-parameter-stack" data-ui="content.design-review.settings-text">
        <TextSelectField
          disabled={disabled}
          label={translate('content.designReview.fontFamily')}
          options={getFontFamilyOptions(fieldState(state, actions, 'font-family').value)}
          {...fieldState(state, actions, 'font-family')}
          onChange={(value) => change('font-family', value)}
        />
        <div
          className="sniptale-design-review-pair"
          data-stepper-density="paired"
          data-ui="content.design-review.font-metrics"
        >
          <NumericField
            stacked
            disabled={disabled}
            label={translate('content.designReview.fontSize')}
            target={state.selection?.element}
            {...fieldState(state, actions, 'font-size')}
            onChange={(value) => change('font-size', value)}
          />
          <TextSelectField
            stacked
            disabled={disabled}
            label={translate('content.designReview.fontWeight')}
            options={getFontWeightOptions(fieldState(state, actions, 'font-weight').value)}
            {...fieldState(state, actions, 'font-weight')}
            onChange={(value) => change('font-weight', value)}
          />
        </div>
        <ColorField
          disabled={disabled}
          label={translate('content.designReview.color')}
          {...fieldState(state, actions, 'color')}
          onChange={(value) => change('color', value)}
        />
        <TextAlignButtons actions={actions} disabled={disabled} state={state} />
        <InspectorDisclosureView
          dataUi="content.design-review.typography-more"
          variant="structural"
          label={translate('content.designReview.typographyMore')}
          open={moreOpen}
          onOpenChange={setMoreOpen}
          bodyClassName="sniptale-parameter-stack pt-1.5"
        >
          <TextModeButtons actions={actions} disabled={disabled} state={state} />
          <TextSpacingFields actions={actions} disabled={disabled} state={state} />
        </InspectorDisclosureView>
      </div>
    );

  return (
    <div className="sniptale-parameter-stack" data-ui="content.design-review.settings-text">
      <div className="sniptale-parameter-stack">
        <TextModeButtons actions={actions} disabled={disabled} state={state} />
        <TextAlignButtons actions={actions} disabled={disabled} state={state} />
      </div>
      <div data-ui="content.design-review.typography-fields" className="sniptale-parameter-stack">
        <div className="col-span-1">
          <ColorField
            disabled={disabled}
            label={translate('content.designReview.color')}
            {...fieldState(state, actions, 'color')}
            onChange={(value) => change('color', value)}
          />
        </div>
        <TextSelectField
          className="col-span-1"
          disabled={disabled}
          label={translate('content.designReview.fontFamily')}
          options={getFontFamilyOptions(fieldState(state, actions, 'font-family').value)}
          {...fieldState(state, actions, 'font-family')}
          onChange={(value) => change('font-family', value)}
        />
        <TextNumericFields actions={actions} disabled={disabled} state={state} />
      </div>
    </div>
  );
}

function TextNumericFields({ actions, disabled, state }: SectionProps) {
  const change = actions.updateValue;

  return (
    <>
      <NumericField
        disabled={disabled}
        label={translate('content.designReview.fontSize')}
        target={state.selection?.element}
        {...fieldState(state, actions, 'font-size')}
        onChange={(value) => change('font-size', value)}
      />
      <TextSpacingFields actions={actions} disabled={disabled} state={state} />
    </>
  );
}

function TextSpacingFields({ actions, disabled, state }: SectionProps) {
  return (
    <div
      className="sniptale-design-review-pair"
      data-stepper-density="paired"
      data-ui="content.design-review.text-spacing"
    >
      <NumericField
        stacked
        rawCss
        disabled={disabled}
        label={translate('content.designReview.lineHeight')}
        target={state.selection?.element}
        {...fieldState(state, actions, 'line-height')}
        onStep={(value, direction) => stepTypographyCssMetric('line-height', value, direction)}
        onChange={(value) => actions.updateValue('line-height', value)}
      />
      <NumericField
        stacked
        rawCss
        disabled={disabled}
        label={translate('content.designReview.letterSpacing')}
        target={state.selection?.element}
        {...fieldState(state, actions, 'letter-spacing')}
        onStep={(value, direction) => stepTypographyCssMetric('letter-spacing', value, direction)}
        onChange={(value) =>
          actions.updateValue(
            'letter-spacing',
            normalizeTypographyCssMetric('letter-spacing', value)
          )
        }
      />
    </div>
  );
}
