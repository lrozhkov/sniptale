import { useState } from 'react';
import { Pause, Play, Square, Trash2 } from 'lucide-react';
import { translate, type AppLocale } from '../../../../platform/i18n';
import { localizePreviewCopy } from '../../support/copy';
import { designSystemPreview, type DesignSystemVariantPreview } from '../../support/provider';
import { actionFooterThreeColumnGridClassName } from '../../../../ui/popup-shell/action-footer/tokens';
import { PopupActionButton } from '../../../../ui/popup-shell/action-button/index';

type ActionFeedback = 'idle' | 'paused' | 'resumed' | 'stopped' | 'cancelled';

const FEEDBACK_COPY: Record<ActionFeedback, readonly [string, string]> = {
  idle: ['Нажмите кнопку, чтобы проверить отклик', 'Click any action to test feedback'],
  paused: ['Запись поставлена на паузу', 'Recording paused'],
  resumed: ['Запись продолжена', 'Recording resumed'],
  stopped: ['Остановка и сохранение записи', 'Stop recording triggered'],
  cancelled: ['Отмена текущей записи', 'Cancel recording triggered'],
};

function PopupActionButtonsExample({ locale }: { locale: AppLocale }) {
  const [isPaused, setIsPaused] = useState(false);
  const [feedback, setFeedback] = useState<ActionFeedback>('idle');

  const pauseLabel = isPaused
    ? translate('popup.video.resumeButton', locale)
    : translate('popup.video.pauseButton', locale);
  const stopLabel = translate('popup.video.stopButton', locale);
  const cancelLabel = translate('popup.video.cancelButton', locale);

  return (
    <div className="flex w-full max-w-[320px] flex-col gap-2">
      <div className={actionFooterThreeColumnGridClassName}>
        <PopupActionButton
          icon={isPaused ? Play : Pause}
          label={pauseLabel}
          title={pauseLabel}
          iconClassName="text-[var(--sniptale-color-text-primary)]"
          tone="secondary"
          onClick={() => {
            const nextPaused = !isPaused;
            setIsPaused(nextPaused);
            setFeedback(nextPaused ? 'paused' : 'resumed');
          }}
        />
        <PopupActionButton
          icon={Square}
          label={stopLabel}
          title={stopLabel}
          iconClassName="text-[var(--sniptale-color-text-primary)]"
          tone="primary"
          onClick={() => {
            setIsPaused(false);
            setFeedback('stopped');
          }}
        />
        <PopupActionButton
          icon={Trash2}
          label={cancelLabel}
          ariaLabel={cancelLabel}
          title={cancelLabel}
          iconClassName="text-[var(--sniptale-color-danger)]"
          tone="secondary"
          compact
          onClick={() => {
            setIsPaused(false);
            setFeedback('cancelled');
          }}
        />
      </div>
      <div
        role="status"
        data-ui="design-system.popup-action-button.feedback"
        className="text-[11px] leading-4 text-[var(--sniptale-color-text-dim)]"
      >
        {localizePreviewCopy(locale, FEEDBACK_COPY[feedback])}
      </div>
    </div>
  );
}

export function buildPopupActionButtonSharedPreviews(
  locale: AppLocale
): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.popup-action-button',
      'actions',
      <PopupActionButtonsExample locale={locale} />
    ),
  ];
}
