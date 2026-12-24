import { useState } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { getProductPreviewCopy } from '../support/product';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import {
  ProductField,
  ProductInput,
  ProductKeyboardHint,
  ProductRange,
  ProductSelect,
  ProductTextarea,
} from '@sniptale/ui/product-form-controls';

function ProductInputPreview({ initialValue }: { initialValue: string }) {
  const [value, setValue] = useState(initialValue);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={132} className="justify-start">
      <div className="w-full">
        <ProductField>
          <ProductInput
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            className="max-w-[320px]"
          />
        </ProductField>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ProductTextareaPreview({ initialValue }: { initialValue: string }) {
  const [value, setValue] = useState(initialValue);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={192} className="justify-start">
      <div className="w-full">
        <ProductField>
          <ProductTextarea
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            className="h-[120px] max-w-[360px]"
          />
        </ProductField>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ProductCheckboxPreview({ label }: { label: string }) {
  const [checked, setChecked] = useState(true);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={120} className="justify-start">
      <div className="w-full">
        <label
          className="inline-flex min-h-8 cursor-pointer items-center gap-2
            text-[13px] text-[var(--sniptale-color-text-secondary)]"
        >
          <input
            type="checkbox"
            className="sniptale-checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.currentTarget.checked)}
          />
          <span>{label}</span>
        </label>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ProductSelectPreview({ presetA, presetB }: { presetA: string; presetB: string }) {
  const [value, setValue] = useState<'preset-a' | 'preset-b'>('preset-a');

  return (
    <DesignSystemFloatingPreviewFrame minHeight={132} className="justify-start">
      <div className="w-full">
        <ProductField>
          <ProductSelect
            value={value}
            onChange={setValue}
            options={[
              { value: 'preset-a', label: presetA },
              { value: 'preset-b', label: presetB },
            ]}
            className="max-w-[320px]"
          />
        </ProductField>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ProductRangePreview() {
  const [value, setValue] = useState(72);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={120} className="justify-start">
      <div className="flex w-full items-center gap-4">
        <ProductRange
          min={0}
          max={100}
          value={value}
          onChange={(event) => setValue(Number(event.currentTarget.value))}
          className="flex-1"
        />
        <span className="text-xs text-[var(--sniptale-color-text-dim)]">{value}%</span>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function renderKeyboardHintPreview(copy: ReturnType<typeof getProductPreviewCopy>) {
  return (
    <DesignSystemFloatingPreviewFrame minHeight={120} className="justify-start">
      <div className="w-full">
        <ProductKeyboardHint shortcut="Ctrl+Enter">{copy.formKbdLabel}</ProductKeyboardHint>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

export function buildProductFormControlsPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  const copy = getProductPreviewCopy(locale);

  return [
    designSystemPreview(
      'product.ui.form-controls',
      'input',
      <ProductInputPreview initialValue={copy.formInputValue} />
    ),
    designSystemPreview(
      'product.ui.form-controls',
      'textarea',
      <ProductTextareaPreview key={copy.formTextareaValue} initialValue={copy.formTextareaValue} />
    ),
    designSystemPreview(
      'product.ui.form-controls',
      'checkbox',
      <ProductCheckboxPreview label={copy.formCheckboxLabel} />
    ),
    designSystemPreview(
      'product.ui.form-controls',
      'select',
      <ProductSelectPreview presetA={copy.presetA} presetB={copy.presetB} />
    ),
    designSystemPreview('product.ui.form-controls', 'range', <ProductRangePreview />),
    designSystemPreview('product.ui.form-controls', 'kbd', renderKeyboardHintPreview(copy)),
  ];
}
