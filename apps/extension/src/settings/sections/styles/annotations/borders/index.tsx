import { translate } from '../../../../../platform/i18n';
import { settingsEmptyStateClassName, settingsSectionClassName } from '../../../../section-surface';
import { DelayedSettingsCenteredLoadingState } from '../../../../section-surface/loading-state';
import { HighlighterSectionContent } from './content';
import { useHighlighterSection } from './useHighlighterSection';

export function HighlighterSection() {
  const controller = useHighlighterSection();
  const { settings } = controller.status;

  if (controller.status.isLoading) {
    return <DelayedSettingsCenteredLoadingState />;
  }

  if (!settings) {
    return (
      <section className={settingsSectionClassName} data-ui="settings.annotations.borders">
        <div className={settingsEmptyStateClassName} role="alert">
          <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
            {translate('common.states.error')}
            {translate('highlighter.section.loadErrorSuffix')}
          </p>
        </div>
      </section>
    );
  }

  return <HighlighterSectionContent presets={controller.presets} settings={settings} />;
}
