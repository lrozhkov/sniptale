import { useState } from 'react';
import { Bold, Italic, Trash2 } from 'lucide-react';
import { getProductPreviewCopy } from '../support/product';
import type { AppLocale } from '../../../platform/i18n';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import {
  ProductGlassToolbar,
  ProductGlassToolbarButton,
  ProductGlassToolbarDivider,
} from '@sniptale/ui/product-glass-toolbar';

import { ProductActionButton } from '@sniptale/ui/product-modal/actions';

function CaptionTools({ locale }: { locale: AppLocale }) {
  const ru = locale === 'ru';
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(true);
  const [deleted, setDeleted] = useState(false);
  const label = getProductPreviewCopy(locale).delete;
  if (deleted)
    return (
      <ProductActionButton compact tone="secondary" onClick={() => setDeleted(false)}>
        {ru ? 'Восстановить подпись' : 'Restore caption'}
      </ProductActionButton>
    );
  return (
    <div className="grid justify-items-center gap-3">
      <span style={{ fontWeight: bold ? 700 : 400, fontStyle: italic ? 'italic' : 'normal' }}>
        {ru ? 'Подпись к кадру' : 'Frame caption'}
      </span>
      <ProductGlassToolbar>
        <ProductGlassToolbarButton
          title={ru ? 'Жирный' : 'Bold'}
          aria-label={ru ? 'Жирный' : 'Bold'}
          active={bold}
          aria-pressed={bold}
          onClick={() => setBold(!bold)}
        >
          <Bold size={16} />
        </ProductGlassToolbarButton>
        <ProductGlassToolbarButton
          title={ru ? 'Курсив' : 'Italic'}
          aria-label={ru ? 'Курсив' : 'Italic'}
          active={italic}
          aria-pressed={italic}
          onClick={() => setItalic(!italic)}
        >
          <Italic size={16} />
        </ProductGlassToolbarButton>
        <ProductGlassToolbarDivider />
        <ProductGlassToolbarButton
          danger
          aria-label={label}
          title={label}
          onClick={() => setDeleted(true)}
        >
          <Trash2 size={16} />
        </ProductGlassToolbarButton>
      </ProductGlassToolbar>
    </div>
  );
}

export function buildProductGlassToolbarPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'product.ui.glass-toolbar',
      'default',
      <DesignSystemFloatingPreviewFrame minHeight={112}>
        <CaptionTools locale={locale} />
      </DesignSystemFloatingPreviewFrame>
    ),
  ];
}
