import { useState } from 'react';
import { AlignCenter, AlignLeft } from 'lucide-react';
import type { AppLocale } from '../../../platform/i18n';
import { localizePreviewCopy } from '../support/copy';
import type { getProductPreviewCopy } from '../support/product';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import {
  ProductGlassBoldButton,
  ProductGlassChip,
  ProductGlassColorOption,
  ProductGlassColorPalette,
  ProductGlassIconButton,
  ProductGlassInput,
  ProductGlassPresetItem,
  ProductGlassPresetList,
  ProductGlassPresetMeta,
  ProductGlassPresetName,
  ProductGlassPresetPreview,
  ProductGlassRow,
} from '@sniptale/ui/product-glass-controls/controls';
import { buildGridLayoutPreviews, buildRowLayoutPreviews } from './preview-layout-builders';

import { CompactColorSelector } from '../../../ui/color-selector';

type ProductPreviewCopy = ReturnType<typeof getProductPreviewCopy>;

const PALETTE_SWATCHES = ['#0080ff', '#22c55e', '#ef4444'];
const EXTRA_SWATCH = '#f59e0b';
const ALL_COLOR_SWATCHES = [...PALETTE_SWATCHES, EXTRA_SWATCH];

function ChipPreview({ locale }: { locale: AppLocale }) {
  const [selected, setSelected] = useState<'numbers' | 'letters'>('numbers');
  const numbersLabel = localizePreviewCopy(locale, ['Числа', 'Numbers']);
  const lettersLabel = localizePreviewCopy(locale, ['Буквы', 'Letters']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={112}>
      <ProductGlassRow>
        <ProductGlassChip
          active={selected === 'numbers'}
          aria-pressed={selected === 'numbers'}
          onClick={() => setSelected('numbers')}
        >
          {numbersLabel}
        </ProductGlassChip>
        <ProductGlassChip
          active={selected === 'letters'}
          aria-pressed={selected === 'letters'}
          onClick={() => setSelected('letters')}
        >
          {lettersLabel}
        </ProductGlassChip>
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

function IconButtonPreview({ locale }: { locale: AppLocale }) {
  const [selected, setSelected] = useState<'left' | 'center'>('left');
  const alignLeftLabel = localizePreviewCopy(locale, ['По левому краю', 'Align left']);
  const alignCenterLabel = localizePreviewCopy(locale, ['По центру', 'Align center']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={112}>
      <ProductGlassRow>
        <ProductGlassIconButton
          active={selected === 'left'}
          aria-pressed={selected === 'left'}
          aria-label={alignLeftLabel}
          title={alignLeftLabel}
          onClick={() => setSelected('left')}
        >
          <AlignLeft className="h-4 w-4" />
        </ProductGlassIconButton>
        <ProductGlassIconButton
          active={selected === 'center'}
          aria-pressed={selected === 'center'}
          aria-label={alignCenterLabel}
          title={alignCenterLabel}
          onClick={() => setSelected('center')}
        >
          <AlignCenter className="h-4 w-4" />
        </ProductGlassIconButton>
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

function InputPreview({ copy }: { copy: ProductPreviewCopy }) {
  const [query, setQuery] = useState('');
  return (
    <DesignSystemFloatingPreviewFrame minHeight={96}>
      <ProductGlassInput
        className="max-w-[320px]"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        aria-label={copy.effectSearch}
        placeholder={copy.effectSearch}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setQuery('');
        }}
      />
    </DesignSystemFloatingPreviewFrame>
  );
}

function PresetListPreview({ locale }: { locale: AppLocale }) {
  const [selected, setSelected] = useState<'accent' | 'backdrop'>('accent');
  const accentLabel = localizePreviewCopy(locale, ['Акцентная рамка', 'Accent frame']);
  const backdropLabel = localizePreviewCopy(locale, ['Мягкая подложка', 'Soft backdrop']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={176}>
      <ProductGlassPresetList className="max-w-[320px]">
        <ProductGlassPresetItem
          active={selected === 'accent'}
          aria-pressed={selected === 'accent'}
          onClick={() => setSelected('accent')}
        >
          <ProductGlassPresetPreview />
          <ProductGlassPresetMeta>
            <ProductGlassPresetName>{accentLabel}</ProductGlassPresetName>
          </ProductGlassPresetMeta>
        </ProductGlassPresetItem>
        <ProductGlassPresetItem
          active={selected === 'backdrop'}
          aria-pressed={selected === 'backdrop'}
          onClick={() => setSelected('backdrop')}
        >
          <ProductGlassPresetPreview />
          <ProductGlassPresetMeta>
            <ProductGlassPresetName>{backdropLabel}</ProductGlassPresetName>
          </ProductGlassPresetMeta>
        </ProductGlassPresetItem>
      </ProductGlassPresetList>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ColorTriggerPreview({ locale }: { locale: AppLocale }) {
  const [color, setColor] = useState(PALETTE_SWATCHES[0]!);
  const colorLabel = localizePreviewCopy(locale, ['Цвет акцента', 'Accent color']);
  const isExtraActive = color.toLowerCase() === EXTRA_SWATCH.toLowerCase();

  return (
    <DesignSystemFloatingPreviewFrame minHeight={120}>
      <ProductGlassRow>
        <CompactColorSelector
          label={colorLabel}
          title={colorLabel}
          value={color}
          palette={ALL_COLOR_SWATCHES}
          paletteInPicker
          pickerOnly
          onChange={setColor}
        />
        <ProductGlassColorPalette colors={PALETTE_SWATCHES} value={color} onSelect={setColor} />
        <ProductGlassColorOption
          active={isExtraActive}
          aria-label={`${colorLabel}: ${EXTRA_SWATCH}`}
          aria-pressed={isExtraActive}
          onClick={() => setColor(EXTRA_SWATCH)}
          style={{ backgroundColor: EXTRA_SWATCH }}
          title={EXTRA_SWATCH}
        />
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

function BoldButtonPreview({ locale }: { locale: AppLocale }) {
  const [active, setActive] = useState(true);
  const boldLabel = localizePreviewCopy(locale, ['Полужирный', 'Bold']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={112}>
      <ProductGlassRow>
        <ProductGlassBoldButton
          active={active}
          aria-pressed={active}
          aria-label={boldLabel}
          title={boldLabel}
          onClick={() => setActive((prev) => !prev)}
        >
          <span className="text-[14px] font-bold">B</span>
        </ProductGlassBoldButton>
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

function buildPrimaryControlPreviews(locale: AppLocale) {
  return [
    designSystemPreview('product.ui.glass-controls', 'chip', <ChipPreview locale={locale} />),
    designSystemPreview(
      'product.ui.glass-controls',
      'icon-button',
      <IconButtonPreview locale={locale} />
    ),
  ];
}

function buildValueControlPreviews(copy: ProductPreviewCopy, locale: AppLocale) {
  return [
    designSystemPreview('product.ui.glass-controls', 'input', <InputPreview copy={copy} />),
    designSystemPreview(
      'product.ui.glass-controls',
      'preset-list',
      <PresetListPreview locale={locale} />
    ),
  ];
}

function buildColorAndActionPreviews(locale: AppLocale) {
  return [
    designSystemPreview(
      'product.ui.glass-controls',
      'color-trigger',
      <ColorTriggerPreview locale={locale} />
    ),
    designSystemPreview(
      'product.ui.glass-controls',
      'bold-button',
      <BoldButtonPreview locale={locale} />
    ),
  ];
}

export function buildProductGlassControlsVariantPreviews(
  copy: ProductPreviewCopy,
  locale: AppLocale
): DesignSystemVariantPreview[] {
  return [
    ...buildPrimaryControlPreviews(locale),
    ...buildValueControlPreviews(copy, locale),
    ...buildColorAndActionPreviews(locale),
    ...buildGridLayoutPreviews(locale),
    ...buildRowLayoutPreviews(locale),
  ];
}
