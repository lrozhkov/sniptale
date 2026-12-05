import { translate } from '../../../../../platform/i18n';
import type { AiProvidersSectionState } from '../controller/types';
import { SettingsGroup, SettingsStateChoice } from '../../../../section-surface';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';

function getChromeAiStatusCopy(state: AiProvidersSectionState['chromeAi']): string {
  if (state.isChecking) {
    return translate('settings.aiProviders.chromeAiChecking');
  }
  if (state.isSettingUp) {
    return state.setupProgress === null
      ? translate('settings.aiProviders.chromeAiPreparing')
      : `${translate('settings.aiProviders.chromeAiPreparing')} ${state.setupProgress}%`;
  }
  if (state.enabled) {
    return translate('settings.aiProviders.chromeAiEnabledDescription');
  }
  if (state.availability === 'available') {
    return translate('settings.aiProviders.chromeAiAvailable');
  }
  if (state.availability === 'downloadable' || state.availability === 'downloading') {
    return translate('settings.aiProviders.chromeAiDownloadable');
  }

  return translate('settings.aiProviders.chromeAiUnsupported');
}

export function AIProvidersChromeAiCard(props: { state: AiProvidersSectionState }) {
  const { chromeAi } = props.state;
  const disabled =
    chromeAi.isChecking ||
    chromeAi.isSettingUp ||
    (!chromeAi.enabled &&
      (chromeAi.availability === 'unsupported' || chromeAi.availability === 'unavailable'));

  return (
    <div className="w-full max-w-[560px]">
      <SettingsGroup title={translate('settings.aiProviders.chromeAiTab')}>
        <SettingsStateChoice
          label={translate('settings.aiProviders.chromeAiTitle')}
          value={chromeAi.enabled}
          disabled={disabled}
          onChange={(next) => {
            if (next !== chromeAi.enabled) {
              void chromeAi.handleToggle();
            }
          }}
        />

        <div className="space-y-1.5 px-2 pt-1">
          {chromeAi.error ? (
            <p role="alert" className="text-xs leading-4 text-[var(--sniptale-color-danger)]">
              {chromeAi.error}
            </p>
          ) : (
            <p
              role="status"
              className="text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]"
            >
              {getChromeAiStatusCopy(chromeAi)}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <ProductActionButton
              compact
              tone="secondary"
              disabled={
                !chromeAi.enabled ||
                chromeAi.isChecking ||
                chromeAi.isSettingUp ||
                chromeAi.testStatus === 'running'
              }
              onClick={() => void chromeAi.handleTest()}
            >
              {chromeAi.testStatus === 'running'
                ? translate('settings.aiProviders.chromeAiTestRunning')
                : translate('settings.aiProviders.chromeAiTestAction')}
            </ProductActionButton>
            {chromeAi.testStatus === 'success' ? (
              <span
                role="status"
                className="text-xs leading-4 text-[var(--sniptale-color-success)]"
              >
                {translate('settings.aiProviders.chromeAiTestSuccess')}
              </span>
            ) : null}
          </div>
        </div>
      </SettingsGroup>
    </div>
  );
}
