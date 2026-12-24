import { useState } from 'react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { AppLocale } from '../../../../platform/i18n';
import { getProductPreviewCopy } from '../../support/product';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../../support/provider';

type PreviewDialogState = 'open' | 'confirmed' | 'cancelled';

function InteractiveConfirmDialogPreview(props: {
  title: string;
  message: string;
  cancelText: string;
  confirmText: string;
  confirmTone: 'primary' | 'danger';
  confirmedStatus: string;
  cancelledStatus: string;
  reopenLabel: string;
}) {
  const [state, setState] = useState<PreviewDialogState>('open');

  return (
    <DesignSystemFloatingPreviewFrame minHeight={220}>
      {state === 'open' ? (
        <ProductConfirmDialog
          title={props.title}
          message={props.message}
          cancelText={props.cancelText}
          confirmText={props.confirmText}
          confirmTone={props.confirmTone}
          onCancel={() => setState('cancelled')}
          onConfirm={() => setState('confirmed')}
        />
      ) : (
        <div
          data-confirm-preview-state={state}
          className="flex flex-col items-center gap-3 text-center"
        >
          <p className="sniptale-confirm-message">
            {state === 'confirmed' ? props.confirmedStatus : props.cancelledStatus}
          </p>
          <ProductActionButton tone="secondary" compact onClick={() => setState('open')}>
            {props.reopenLabel}
          </ProductActionButton>
        </div>
      )}
    </DesignSystemFloatingPreviewFrame>
  );
}

export function buildProductConfirmDialogPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  const copy = getProductPreviewCopy(locale);
  const isRu = locale === 'ru';

  return [
    designSystemPreview(
      'product.ui.confirm-dialog',
      'default',
      <InteractiveConfirmDialogPreview
        title={isRu ? 'Применить изменения?' : 'Apply changes?'}
        message={
          isRu
            ? 'Новые параметры сразу вступят в силу для текущего шаблона.'
            : 'Updated settings will take effect immediately for the current template.'
        }
        cancelText={copy.cancel}
        confirmText={copy.continue}
        confirmTone="primary"
        confirmedStatus={isRu ? 'Изменения применены.' : 'Changes applied.'}
        cancelledStatus={isRu ? 'Действие отменено.' : 'Action cancelled.'}
        reopenLabel={isRu ? 'Открыть снова' : 'Reopen dialog'}
      />
    ),
    designSystemPreview(
      'product.ui.confirm-dialog',
      'danger',
      <InteractiveConfirmDialogPreview
        title={copy.confirmDeleteTitle}
        message={copy.confirmDeleteMessage}
        cancelText={copy.cancel}
        confirmText={copy.confirmDeletion}
        confirmTone="danger"
        confirmedStatus={isRu ? 'Шаблон удалён.' : 'Template deleted.'}
        cancelledStatus={isRu ? 'Удаление отменено.' : 'Deletion cancelled.'}
        reopenLabel={isRu ? 'Открыть снова' : 'Reopen dialog'}
      />
    ),
  ];
}
