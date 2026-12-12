import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  SettingsSubpageTabs,
  settingsPanelClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { translate } from '../../../../../platform/i18n';
import { AIProvidersModelsCard } from './models-card';
import { AIProvidersProvidersCard } from './cards';
import type { AiProvidersSectionState } from '../controller/types';
import { AIProvidersChromeAiCard } from './chrome-ai-card';
import { AIProvidersSectionModals } from './modals';
import { SettingsSecretProtectionParticipantSummary } from '../../../../secret-protection/context';

type AiConnectionsView = 'integrations' | 'chrome-ai';

const loadErrorBannerClassName = [
  'flex flex-wrap items-center justify-between gap-3 rounded-md border',
  'border-[var(--sniptale-color-danger)]/30 bg-[var(--sniptale-color-danger)]/5',
  'px-3 py-2.5 text-sm',
].join(' ');

function resolveView(view: string | undefined): AiConnectionsView {
  return view === 'chrome-ai' ? view : 'integrations';
}

function AIProvidersLoadErrorBanner(props: {
  error: string;
  isLoading: boolean;
  onRetry: () => Promise<void>;
}) {
  return (
    <div role="alert" className={loadErrorBannerClassName}>
      <span className="text-[var(--sniptale-color-danger)]">{props.error}</span>
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.isLoading}
        onClick={() => {
          void props.onRetry().catch(() => undefined);
        }}
      >
        {translate('common.actions.retry')}
      </ProductActionButton>
    </div>
  );
}

export function AIProvidersSectionContent(props: {
  state: AiProvidersSectionState;
  view?: string;
  onViewChange?: (view: string) => void;
}) {
  const { state } = props;
  const activeView =
    import.meta.env.MODE === 'standalone' ? 'integrations' : resolveView(props.view);
  const showOnlyLoadError =
    Boolean(state.loadError) && state.providers.length === 0 && state.models.length === 0;

  return (
    <div className={settingsSectionClassName}>
      {import.meta.env.MODE !== 'standalone' && (
        <SettingsSubpageTabs
          activeId={activeView}
          ariaLabel={translate('settings.aiProviders.tabsLabel')}
          items={[
            { id: 'integrations', label: translate('settings.aiProviders.integrationsTab') },
            { id: 'chrome-ai', label: translate('settings.aiProviders.chromeAiTab') },
          ]}
          onChange={props.onViewChange}
        />
      )}
      {activeView === 'integrations' ? (
        <div className="space-y-5">
          <div className={settingsPanelClassName}>
            <div className="-mx-2">
              <SettingsSecretProtectionParticipantSummary participant="ai" />
            </div>
          </div>
          {state.loadError ? (
            <AIProvidersLoadErrorBanner
              error={state.loadError}
              isLoading={state.isLoading}
              onRetry={state.reloadData}
            />
          ) : null}
          {!showOnlyLoadError ? (
            <>
              <div className={settingsPanelClassName}>
                <AIProvidersProvidersCard state={state} />
              </div>
              <div className={settingsPanelClassName}>
                <AIProvidersModelsCard state={state} />
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {activeView === 'chrome-ai' ? <AIProvidersChromeAiCard state={state} /> : null}
      <AIProvidersSectionModals state={state} />
    </div>
  );
}
