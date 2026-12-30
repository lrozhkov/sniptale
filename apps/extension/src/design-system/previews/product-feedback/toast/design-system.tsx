import { Film } from 'lucide-react';
import { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  ReviewFeedbackHost,
  ReviewFeedbackProvider,
  ReviewIssue,
  useReviewToast,
} from '../../../../composition/video-review/feedback';
import { translate, type AppLocale } from '../../../../platform/i18n';
import { getProductPreviewCopy } from '../../support/product';
import { ProductCountdownToast, ProductToast } from '@sniptale/ui/product-feedback/toast';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../../support/provider';

function PreviewFailure({
  id,
  label,
  message,
  retry,
}: {
  id: string;
  label: string;
  message: string;
  retry: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <ProductActionButton
        tone="toggle"
        compact
        active={failed}
        aria-pressed={failed}
        onClick={() => setFailed(!failed)}
      >
        {label}
      </ProductActionButton>
      {failed && (
        <ReviewIssue
          id={id}
          tone="error"
          actions={
            <ProductActionButton tone="secondary" compact onClick={() => setFailed(false)}>
              {retry}
            </ProductActionButton>
          }
        >
          {message}
        </ReviewIssue>
      )}
    </>
  );
}

function VideoFeedbackPreview({ locale }: { locale: AppLocale }) {
  const toast = useReviewToast();
  const isRu = locale === 'ru';
  const retry = translate('gallery.videoReview.retry', locale);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        <ProductActionButton
          tone="secondary"
          compact
          onClick={() => toast('success', translate('toolTemplates.copied', locale))}
        >
          {isRu ? 'Успех' : 'Success'}
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          onClick={() =>
            toast('info', translate('gallery.videoReview.sequenceSelectInterval', locale))
          }
        >
          {isRu ? 'Подсказка' : 'Info'}
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          onClick={() =>
            toast('warning', translate('gallery.videoReview.trackEditBlocked', locale))
          }
        >
          {isRu ? 'Ограничение' : 'Warning'}
        </ProductActionButton>
      </div>
      <div className="flex flex-wrap gap-1">
        <PreviewFailure
          id="webcam"
          label={isRu ? 'Сбой камеры' : 'Camera failure'}
          message={translate('gallery.videoReview.webcamFailed', locale)}
          retry={retry}
        />
        <PreviewFailure
          id="playback"
          label={isRu ? 'Сбой воспроизведения' : 'Playback failure'}
          message={translate('gallery.videoReview.playbackFailed', locale)}
          retry={retry}
        />
      </div>
      <DesignSystemFloatingPreviewFrame
        minHeight={220}
        className="@container/player w-full rounded-[var(--sniptale-radius-md)]
          bg-[var(--sniptale-color-surface-canvas)]"
      >
        <Film size={32} aria-hidden className="text-[var(--sniptale-color-text-muted)]" />
        <ReviewFeedbackHost />
      </DesignSystemFloatingPreviewFrame>
    </div>
  );
}

export function buildProductToastPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  const copy = getProductPreviewCopy(locale);

  return [
    designSystemPreview(
      'product.ui.toast',
      'info',
      <DesignSystemFloatingPreviewFrame minHeight={112}>
        <ProductToast message={copy.infoToast} tone="info" duration={60_000} />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.toast',
      'success',
      <DesignSystemFloatingPreviewFrame minHeight={112}>
        <ProductToast message={copy.successToast} tone="success" duration={60_000} />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.toast',
      'warning',
      <DesignSystemFloatingPreviewFrame minHeight={112}>
        <ProductToast message={copy.warningToast} tone="warning" duration={60_000} />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.toast',
      'error',
      <DesignSystemFloatingPreviewFrame minHeight={112}>
        <ProductToast message={copy.errorToast} tone="error" duration={60_000} />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.toast',
      'countdown',
      <DesignSystemFloatingPreviewFrame minHeight={132}>
        <ProductCountdownToast
          count={3}
          labelPrefix={copy.countdownPrefix}
          labelSuffix={copy.countdownSuffix}
          cancelLabel={copy.cancel}
        />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.toast',
      'video-review',
      <ReviewFeedbackProvider locale={locale}>
        <VideoFeedbackPreview locale={locale} />
      </ReviewFeedbackProvider>
    ),
  ];
}
