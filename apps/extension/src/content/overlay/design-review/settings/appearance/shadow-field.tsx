import { CompactColorSelector } from '../../../../../ui/color-selector';
import { CompactSelect } from '../../../../../ui/compact-inspector-controls';
import { WORKSPACE_COLOR_PALETTE } from '../../../../../ui/workspace-color-palettes';
import { translate } from '../../../../../platform/i18n';
import { stepCssLength } from '../css-length';
import { Field } from '../field-shell';
import { CssLengthInput } from '../numeric-field';
import {
  createDefaultBoxShadow,
  resolveCssBoxShadow,
  serializeCssBoxShadow,
  type CssBoxShadow,
} from './css-shadow';

function getShadowModeOptions() {
  return [
    { value: 'none', label: translate('content.designReview.optionNone') },
    { value: 'enabled', label: translate('content.designReview.shadowEnabled') },
  ] as const;
}

function normalizeLengthInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '0px';
  }

  return trimmed.endsWith('px') ? trimmed : `${trimmed}px`;
}

type ShadowFieldModel = {
  mode: 'enabled' | 'none' | 'unsupported';
  shadow: CssBoxShadow;
  source: string;
  unsupported: boolean;
  updateShadow: (patch: Partial<CssBoxShadow>) => void;
};

function useShadowFieldModel(value: string, onChange: (value: string) => void): ShadowFieldModel {
  const resolved = resolveCssBoxShadow(value);
  const shadow = resolved.mode === 'unsupported' ? createDefaultBoxShadow() : resolved.shadow;
  const updateShadow = (patch: Partial<CssBoxShadow>) =>
    onChange(serializeCssBoxShadow({ ...shadow, ...patch }));

  return {
    mode: resolved.mode,
    shadow,
    source: value,
    unsupported: resolved.mode === 'unsupported',
    updateShadow,
  };
}

export function ShadowField(props: {
  defaultValue?: string | undefined;
  target?: Element | null | undefined;
  disabled: boolean;
  label: string;
  modified?: boolean | undefined;
  onChange: (value: string) => void;
  onReset?: (() => void) | undefined;
  value: string;
}) {
  const model = useShadowFieldModel(props.value, props.onChange);

  return (
    <div data-ui="content.design-review.shadow-field" className="grid min-w-0 gap-2">
      <Field
        defaultValue={props.defaultValue}
        label={props.label}
        modified={props.modified}
        onReset={props.onReset}
      >
        <ShadowModeRow
          disabled={props.disabled}
          label={props.label}
          model={model}
          onChange={props.onChange}
        />
      </Field>
      {model.mode === 'enabled' ? (
        <ShadowSubControls disabled={props.disabled} model={model} target={props.target} />
      ) : null}
      {model.unsupported ? <UnsupportedValueNotice /> : null}
    </div>
  );
}

function ShadowModeRow(props: {
  disabled: boolean;
  label: string;
  model: ShadowFieldModel;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-1.5">
      <ShadowPreview model={props.model} />
      <CompactSelect
        menuClassName="sniptale-design-review-focus-layer"
        appearance="plain"
        aria-label={props.label}
        disabled={props.disabled}
        options={
          props.model.unsupported
            ? [
                ...getShadowModeOptions(),
                {
                  value: 'unsupported',
                  label: translate('content.designReview.shadowCustom'),
                  disabled: true,
                },
              ]
            : getShadowModeOptions()
        }
        value={props.model.mode}
        onChange={(nextMode) => {
          if (nextMode === 'unsupported') return;
          props.onChange(
            nextMode === 'none' ? 'none' : serializeCssBoxShadow(createDefaultBoxShadow())
          );
        }}
      />
    </div>
  );
}

function ShadowPreview(props: { model: ShadowFieldModel }) {
  return (
    <div
      aria-hidden="true"
      className={[
        'h-8 rounded-[4px] border bg-[var(--sniptale-color-surface-panel)]',
        'border-[color:var(--sniptale-color-field-border)]',
      ].join(' ')}
      style={{
        boxShadow:
          props.model.mode === 'enabled'
            ? serializeCssBoxShadow(props.model.shadow)
            : props.model.unsupported
              ? props.model.source
              : undefined,
      }}
    />
  );
}

function ShadowSubControls(props: {
  disabled: boolean;
  model: ShadowFieldModel;
  target?: Element | null | undefined;
}) {
  const colorLabel = translate('content.designReview.shadowColor');
  return (
    <div
      data-ui="content.design-review.shadow-sub-controls"
      className="sniptale-design-review-pair"
      data-stepper-density="paired"
    >
      <ShadowLengthInput
        disabled={props.disabled}
        target={props.target}
        label={translate('content.designReview.shadowOffsetX')}
        value={props.model.shadow.x}
        onChange={(x) => props.model.updateShadow({ x })}
      />
      <ShadowLengthInput
        disabled={props.disabled}
        target={props.target}
        label={translate('content.designReview.shadowOffsetY')}
        value={props.model.shadow.y}
        onChange={(y) => props.model.updateShadow({ y })}
      />
      <ShadowLengthInput
        disabled={props.disabled}
        target={props.target}
        label={translate('content.designReview.shadowBlur')}
        minimum={0}
        value={props.model.shadow.blur}
        onChange={(blur) => props.model.updateShadow({ blur })}
      />
      <ShadowLengthInput
        disabled={props.disabled}
        target={props.target}
        label={translate('content.designReview.shadowSpread')}
        value={props.model.shadow.spread}
        onChange={(spread) => props.model.updateShadow({ spread })}
      />
      <div className="col-span-full">
        <Field label={colorLabel}>
          <CompactColorSelector
            layerClassName="sniptale-design-review-focus-layer"
            disabled={props.disabled}
            nativeValuePointerEditing
            floatingPlacement="side"
            label={colorLabel}
            title={colorLabel}
            palette={WORKSPACE_COLOR_PALETTE}
            recentColors={[props.model.shadow.color]}
            triggerVariant="swatch"
            value={props.model.shadow.color}
            onChange={(color) => props.model.updateShadow({ color })}
          />
        </Field>
      </div>
    </div>
  );
}

function ShadowLengthInput(props: {
  disabled: boolean;
  target?: Element | null | undefined;
  label: string;
  minimum?: number | undefined;
  onChange: (value: string) => void;
  value: string;
}) {
  const normalize = (value: string) => {
    const normalized = normalizeLengthInput(value);
    const numeric = Number(normalized.replace(/px$/u, ''));
    if (!Number.isFinite(numeric)) return props.value;
    return props.minimum === undefined ? `${numeric}px` : `${Math.max(props.minimum, numeric)}px`;
  };
  return (
    <Field label={props.label} stacked>
      <CssLengthInput
        ariaLabel={props.label}
        compact
        rawCss
        defaultValue="0px"
        target={props.target}
        disabled={props.disabled}
        value={props.value}
        onNormalizeInput={normalize}
        onStep={(currentValue, direction) => {
          const normalized = normalize(currentValue);
          return normalize(stepCssLength(normalized, undefined, direction));
        }}
        onChange={props.onChange}
      />
    </Field>
  );
}

function UnsupportedValueNotice() {
  return (
    <div className="text-[12px] leading-[16px] font-medium text-[var(--sniptale-color-warning)]">
      {translate('content.designReview.unsupportedCssValue')}
    </div>
  );
}
