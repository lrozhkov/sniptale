import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import type { AppLocale } from '../../../platform/i18n';
import { localizePreviewCopy } from '../support/copy';
import { DesignSystemFloatingPreviewFrame, designSystemPreview } from '../support/provider';
import {
  ProductGlassArrowGrid,
  ProductGlassChip,
  ProductGlassDimMarker,
  ProductGlassIconButton,
  ProductGlassMiniButton,
  ProductGlassRow,
  ProductGlassThreeColumnGrid,
} from '@sniptale/ui/product-glass-controls/controls';

function ArrowGridPreview({ locale }: { locale: AppLocale }) {
  const [direction, setDirection] = useState<'up' | 'left' | 'right' | 'down'>('right');
  const upLabel = localizePreviewCopy(locale, ['Сместить вверх', 'Offset up']);
  const leftLabel = localizePreviewCopy(locale, ['Сместить влево', 'Offset left']);
  const rightLabel = localizePreviewCopy(locale, ['Сместить вправо', 'Offset right']);
  const downLabel = localizePreviewCopy(locale, ['Сместить вниз', 'Offset down']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={148}>
      <ProductGlassArrowGrid>
        <span />
        <ProductGlassIconButton
          active={direction === 'up'}
          aria-pressed={direction === 'up'}
          aria-label={upLabel}
          title={upLabel}
          onClick={() => setDirection('up')}
        >
          <ArrowUp className="h-4 w-4" />
        </ProductGlassIconButton>
        <span />
        <ProductGlassIconButton
          active={direction === 'left'}
          aria-pressed={direction === 'left'}
          aria-label={leftLabel}
          title={leftLabel}
          onClick={() => setDirection('left')}
        >
          <ArrowLeft className="h-4 w-4" />
        </ProductGlassIconButton>
        <ProductGlassDimMarker style={{ fontSize: 12 }}>±</ProductGlassDimMarker>
        <ProductGlassIconButton
          active={direction === 'right'}
          aria-pressed={direction === 'right'}
          aria-label={rightLabel}
          title={rightLabel}
          onClick={() => setDirection('right')}
        >
          <ArrowRight className="h-4 w-4" />
        </ProductGlassIconButton>
        <span />
        <ProductGlassIconButton
          active={direction === 'down'}
          aria-pressed={direction === 'down'}
          aria-label={downLabel}
          title={downLabel}
          onClick={() => setDirection('down')}
        >
          <ArrowDown className="h-4 w-4" />
        </ProductGlassIconButton>
        <span />
      </ProductGlassArrowGrid>
    </DesignSystemFloatingPreviewFrame>
  );
}

function ControlRowPreview({ locale }: { locale: AppLocale }) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const labels = [
    localizePreviewCopy(locale, ['Малый', 'Small']),
    localizePreviewCopy(locale, ['Средний', 'Medium']),
    localizePreviewCopy(locale, ['Крупный', 'Large']),
  ];
  const decreaseLabel = localizePreviewCopy(locale, ['Уменьшить размер', 'Decrease size']);
  const increaseLabel = localizePreviewCopy(locale, ['Увеличить размер', 'Increase size']);

  return (
    <DesignSystemFloatingPreviewFrame minHeight={124}>
      <ProductGlassRow spread className="w-full max-w-[320px]">
        <ProductGlassThreeColumnGrid>
          {labels.map((label, index) => (
            <ProductGlassChip
              key={label}
              active={selectedIndex === index}
              aria-pressed={selectedIndex === index}
              onClick={() => setSelectedIndex(index)}
            >
              {label}
            </ProductGlassChip>
          ))}
        </ProductGlassThreeColumnGrid>
        <ProductGlassRow>
          <ProductGlassMiniButton
            aria-label={decreaseLabel}
            title={decreaseLabel}
            onClick={() => setSelectedIndex((prev) => Math.max(0, prev - 1))}
          >
            -
          </ProductGlassMiniButton>
          <ProductGlassMiniButton
            aria-label={increaseLabel}
            title={increaseLabel}
            onClick={() => setSelectedIndex((prev) => Math.min(labels.length - 1, prev + 1))}
          >
            +
          </ProductGlassMiniButton>
        </ProductGlassRow>
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

function buildDimMarkerPreview() {
  return designSystemPreview(
    'product.ui.glass-controls',
    'dim-marker',
    <DesignSystemFloatingPreviewFrame minHeight={108}>
      <ProductGlassRow>
        <ProductGlassDimMarker style={{ fontSize: 12 }}>±</ProductGlassDimMarker>
        <ProductGlassDimMarker style={{ fontSize: 12, fontWeight: 700 }}>A</ProductGlassDimMarker>
      </ProductGlassRow>
    </DesignSystemFloatingPreviewFrame>
  );
}

export function buildGridLayoutPreviews(locale: AppLocale) {
  return [
    designSystemPreview(
      'product.ui.glass-controls',
      'arrow-grid',
      <ArrowGridPreview locale={locale} />
    ),
  ];
}

export function buildRowLayoutPreviews(locale: AppLocale) {
  return [
    designSystemPreview('product.ui.glass-controls', 'row', <ControlRowPreview locale={locale} />),
    buildDimMarkerPreview(),
  ];
}
