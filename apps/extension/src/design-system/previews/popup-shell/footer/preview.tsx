import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import { translate, type AppLocale } from '../../../../platform/i18n';
import { localizePreviewCopy } from '../../support/copy';
import { designSystemPreview, type DesignSystemVariantPreview } from '../../support/provider';
import { PopupFooter } from '../../../../ui/popup-shell/footer/index';
import { PopupFooterAction } from '../../../../ui/popup-shell/footer/action';
import { GitHubIcon } from '../../../../ui/popup-shell/footer/github-icon';

type FooterActionFeedback = 'idle' | 'settings' | 'github';

const FOOTER_FEEDBACK_COPY: Record<FooterActionFeedback, readonly [string, string]> = {
  idle: ['Выберите действие нижней панели', 'Click a footer action to test feedback'],
  settings: ['Открыты настройки расширения', 'Extension settings triggered'],
  github: ['Открыт репозиторий GitHub', 'GitHub link triggered'],
};

function PopupFooterActionsExample({ locale }: { locale: AppLocale }) {
  const [feedback, setFeedback] = useState<FooterActionFeedback>('idle');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <PopupFooterAction
          onClick={() => setFeedback('settings')}
          icon={Settings2}
          label={translate('popup.common.footerSettings', locale)}
        />
        <PopupFooterAction
          onClick={() => setFeedback('github')}
          icon={GitHubIcon}
          label={translate('popup.common.footerGithub', locale)}
          iconOnly
        />
      </div>
      <div
        role="status"
        data-ui="design-system.popup-footer-action.feedback"
        className="text-[11px] leading-4 text-[var(--sniptale-color-text-dim)]"
      >
        {localizePreviewCopy(locale, FOOTER_FEEDBACK_COPY[feedback])}
      </div>
    </div>
  );
}

function PopupFooterExample({
  locale,
  withStatus = false,
}: {
  locale: AppLocale;
  withStatus?: boolean;
}) {
  const [feedback, setFeedback] = useState<FooterActionFeedback>('idle');

  return (
    <div className="flex w-full max-w-[320px] flex-col gap-2">
      <PopupFooter
        onOpenGithub={() => setFeedback('github')}
        onOpenSettings={() => setFeedback('settings')}
        {...(withStatus
          ? { status: <span role="status">{translate('popup.common.syncWaiting', locale)}</span> }
          : {})}
      />
      {feedback !== 'idle' ? (
        <div
          role="status"
          data-ui="design-system.popup-footer.feedback"
          className="text-[11px] leading-4 text-[var(--sniptale-color-text-dim)]"
        >
          {localizePreviewCopy(locale, FOOTER_FEEDBACK_COPY[feedback])}
        </div>
      ) : null}
    </div>
  );
}

export function buildPopupFooterSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.popup-footer-action',
      'actions',
      <PopupFooterActionsExample locale={locale} />
    ),
    designSystemPreview(
      'shared.ui.popup-footer',
      'default',
      <PopupFooterExample locale={locale} />
    ),
    designSystemPreview(
      'shared.ui.popup-footer',
      'status',
      <PopupFooterExample locale={locale} withStatus />
    ),
  ];
}
