import { useState } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { getProductPreviewCopy } from '../support/product';
import {
  DesignSystemFloatingPreviewFrame,
  DialogExample,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import { ProductSaveDialog } from '@sniptale/ui/product-save-dialog';

function SaveDialogLiveExample({ locale }: { locale: AppLocale }) {
  const copy = getProductPreviewCopy(locale);
  const [filename, setFilename] = useState(copy.saveDialogFilenameValue);
  const [destination, setDestination] = useState<'project' | 'system'>('project');

  const destinationLabel =
    destination === 'project'
      ? `${copy.saveDialogItemTitle} (/design/reports)`
      : copy.saveDialogOtherFolderLabel;

  return (
    <DesignSystemFloatingPreviewFrame minHeight={420}>
      <DialogExample locale={locale}>
        {(close) => (
          <ProductSaveDialog
            title={copy.saveDialogTitle}
            subtitle={copy.saveDialogSubtitle}
            closeLabel={copy.close}
            filenameLabel={copy.saveDialogFilenameLabel}
            filename={filename}
            filenamePlaceholder={copy.saveDialogFilenamePlaceholder}
            filenameClearLabel={locale === 'ru' ? 'Очистить имя файла' : 'Clear filename'}
            onFilenameChange={setFilename}
            presetLabel={copy.saveDialogPresetPathsLabel}
            presetCount="1"
            presetItems={[
              {
                id: 'project',
                title: copy.saveDialogItemTitle,
                path: '/design/reports',
                selected: destination === 'project',
              },
            ]}
            presetsEmptyState={copy.saveDialogNoPresets}
            systemFolderLabel={copy.saveDialogOtherFolderLabel}
            systemFolderHint={copy.saveDialogOtherFolderHint}
            systemFolderSelected={destination === 'system'}
            onChoosePreset={() => setDestination('project')}
            onChooseSystemFolder={() => setDestination('system')}
            onClose={close}
            footer={
              <div role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
                {`${destinationLabel} · ${filename || copy.saveDialogFilenamePlaceholder}`}
              </div>
            }
          />
        )}
      </DialogExample>
    </DesignSystemFloatingPreviewFrame>
  );
}

export function buildProductSaveDialogPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'product.ui.modal-shell',
      'save-dialog',
      <SaveDialogLiveExample locale={locale} />
    ),
  ];
}
