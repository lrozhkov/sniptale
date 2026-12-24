import type { AIModel, AIProvider } from '../../../../../contracts/settings';
import { getAIProviderOperations } from '../../../../../contracts/settings/ai-provider';
import {
  getAIModelLifecycle,
  supportsAIProviderModelOperation,
} from '../../../../../contracts/settings/model-operation';
import { formatDateTime, formatNumber, translate } from '../../../../../platform/i18n';

export function ProviderCatalogDetails(props: {
  provider: AIProvider;
  models: AIModel[];
  status?: string;
}) {
  const { provider } = props;
  const models = props.models.filter((model) => model.providerId === provider.id);
  const operations = getAIProviderOperations(provider.connectionType);
  const eligibleCount = models.filter((model) =>
    operations.some((operation) => supportsAIProviderModelOperation(model, provider, operation))
  ).length;
  const incompleteMetadata = models.some(
    (model) =>
      model.source === 'catalog' &&
      model.enabled !== false &&
      (getAIModelLifecycle(model.catalog) === 'active' ||
        getAIModelLifecycle(model.catalog) === 'deprecated') &&
      operations.every(
        (operation) => model.catalog?.capabilities.operations[operation] !== 'supported'
      ) &&
      operations.some((operation) => {
        const support = model.catalog?.capabilities.operations[operation];
        return support === undefined || support === 'unknown';
      })
  );
  const date = (timestamp: number) =>
    formatDateTime(timestamp, { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-[var(--sniptale-color-text-muted)]">
        {props.status ? (
          <p
            className="m-0 font-normal text-[var(--sniptale-color-text-secondary)]"
            data-provider-status
          >
            {props.status}
          </p>
        ) : null}
        {provider.management === 'automatic' ? (
          <>
            <p className="m-0">
              {translate('settings.aiProviders.providerEligibleModels').replace(
                '{count}',
                formatNumber(eligibleCount)
              )}
            </p>
            <p className="m-0">
              {provider.catalogUpdatedAt === undefined
                ? translate('settings.aiProviders.providerCatalogNeverUpdated')
                : translate('settings.aiProviders.providerCatalogUpdated').replace(
                    '{date}',
                    date(provider.catalogUpdatedAt)
                  )}
            </p>
          </>
        ) : null}
        {provider.observation ? (
          <p className="m-0">
            {translate('settings.aiProviders.providerChecked').replace(
              '{date}',
              date(provider.observation.checkedAt)
            )}
          </p>
        ) : null}
      </div>
      {provider.management === 'automatic' && incompleteMetadata ? (
        <p className="m-0 text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('settings.aiProviders.providerCatalogMetadataMissing')}
        </p>
      ) : null}
    </div>
  );
}
