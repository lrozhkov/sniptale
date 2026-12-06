import { CompactColorSelector } from '../../../../ui/color-selector';
import { CompactInput, CompactSelect } from '../../../../ui/compact-inspector-controls';
import { WORKSPACE_COLOR_PALETTE } from '../../../../ui/workspace-color-palettes';
import type { PageStyleProperty } from '@sniptale/runtime-contracts/page-style';
import { translate } from '../../../../platform/i18n';
import { CssLengthInput } from './numeric-field';

type SideValueKind = 'color' | 'length' | 'select' | 'text';

const BORDER_STYLE_OPTIONS = [
  {
    value: 'none',
    get label() {
      return translate('content.designReview.optionNone');
    },
  },
  {
    value: 'solid',
    get label() {
      return translate('content.designReview.optionSolid');
    },
  },
  {
    value: 'dashed',
    get label() {
      return translate('content.designReview.optionDashed');
    },
  },
  {
    value: 'dotted',
    get label() {
      return translate('content.designReview.optionDotted');
    },
  },
  {
    value: 'double',
    get label() {
      return translate('content.designReview.optionDouble');
    },
  },
] as const;

function normalizeBorderStyleValue(value: string): string {
  return value.trim() || 'none';
}

function getBorderStyleOptions(value: string) {
  const normalizedValue = normalizeBorderStyleValue(value);
  if (BORDER_STYLE_OPTIONS.some((option) => option.value === normalizedValue)) {
    return BORDER_STYLE_OPTIONS;
  }

  return [{ value: normalizedValue, label: normalizedValue }, ...BORDER_STYLE_OPTIONS];
}

export function resolveSideValueKind(property: PageStyleProperty): SideValueKind {
  if (property.endsWith('-color')) {
    return 'color';
  }
  if (property.endsWith('-style')) {
    return 'select';
  }

  return 'length';
}

export function SideValueInput(props: {
  ariaLabel?: string;
  compact?: boolean;
  disabled: boolean;
  fallbackValue?: string | undefined;
  kind: SideValueKind;
  target?: Element | null | undefined;
  onChange: (value: string) => void;
  value: string;
}) {
  if (props.kind === 'select') {
    return <SideSelectInput {...props} />;
  }

  if (props.kind === 'color') {
    return <SideColorInput {...props} />;
  }

  if (props.kind !== 'length') {
    return <SideTextInput {...props} />;
  }

  return (
    <CssLengthInput
      ariaLabel={props.ariaLabel ?? ''}
      compact={props.compact}
      defaultValue={props.fallbackValue}
      target={props.target}
      disabled={props.disabled}
      value={props.value}
      onChange={props.onChange}
    />
  );
}

function SideSelectInput(props: {
  ariaLabel?: string;
  compact?: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <CompactSelect
      menuClassName="sniptale-design-review-focus-layer"
      appearance="plain"
      aria-label={props.ariaLabel}
      disabled={props.disabled}
      options={getBorderStyleOptions(props.value)}
      value={normalizeBorderStyleValue(props.value)}
      onChange={props.onChange}
    />
  );
}

function SideColorInput(props: {
  ariaLabel?: string;
  compact?: boolean;
  disabled: boolean;
  fallbackValue?: string | undefined;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <CompactColorSelector
      layerClassName="sniptale-design-review-focus-layer"
      disabled={props.disabled}
      nativeValuePointerEditing
      floatingPlacement="side"
      label={props.ariaLabel ?? ''}
      title={props.ariaLabel ?? ''}
      palette={WORKSPACE_COLOR_PALETTE}
      recentColors={[props.fallbackValue ?? '', props.value].filter(Boolean)}
      triggerVariant="swatch"
      value={props.value || props.fallbackValue || '#27272a'}
      onChange={props.onChange}
    />
  );
}

function SideTextInput(props: {
  ariaLabel?: string;
  compact?: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <div className="sniptale-text-value" data-framed="">
      <CompactInput
        aria-label={props.ariaLabel}
        disabled={props.disabled}
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
    </div>
  );
}
