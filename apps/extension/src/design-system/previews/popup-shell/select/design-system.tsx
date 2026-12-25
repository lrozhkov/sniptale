import { useState } from 'react';
import { translate, type AppLocale } from '../../../../platform/i18n';
import { designSystemPreview, type DesignSystemVariantPreview } from '../../support/provider';
import { PopupSelect } from '../../../../ui/popup-shell/select/index';

export function buildPopupSelectSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.popup-select',
      'default',
      <PopupSelectExample locale={locale} />
    ),
  ];
}

function PopupSelectExample({ locale }: { locale: AppLocale }) {
  const [value, setValue] = useState<'once' | 'hide' | 'repeat'>('once');
  const label = translate('popup.export.captureFloatingElementsLabel', locale);

  return (
    <div className="flex w-full max-w-[280px] min-w-0 items-center justify-between gap-3">
      <span className="min-w-0 flex-1 text-[12px] text-[var(--sniptale-color-text-secondary)]">
        {label}
      </span>
      <PopupSelect
        aria-label={label}
        containerClassName="!w-[116px] !max-w-[116px] flex-none"
        value={value}
        onChange={setValue}
        options={[
          { value: 'once', label: translate('popup.export.captureFloatingOnce', locale) },
          { value: 'hide', label: translate('popup.export.captureFloatingHide', locale) },
          { value: 'repeat', label: translate('popup.export.captureFloatingRepeat', locale) },
        ]}
      />
    </div>
  );
}
