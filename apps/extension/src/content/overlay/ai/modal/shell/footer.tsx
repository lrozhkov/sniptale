import { translate } from '../../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AlertTriangle, Settings2, Square } from 'lucide-react';
import {
  formatAIContextUsageLabel,
  getAIContextUsage,
  requireTrustedAIModalInteraction,
  type AIContextUsage,
} from './helpers';
import { ModelSelector } from './model-selector';
import type { useAIModalState } from '../session';
import { openAIModalSettings } from './settings-navigation';

export function AIModalFooter({
  availableModels,
  modelSelection,
  disabledSubmit,
  hasSelectedData = true,
  isLoading,
  retry = false,
  onCancelLoading,
  onClose,
  onSelectModel,
  onSubmit,
  providers,
  selectedModelId,
  selectedData,
  totalTokens,
}: {
  availableModels: ReturnType<typeof useAIModalState>['availableModels'];
  modelSelection: ReturnType<typeof useAIModalState>['modelSelection'];
  disabledSubmit: boolean;
  hasSelectedData?: boolean;
  isLoading: boolean;
  retry?: boolean;
  onCancelLoading?: () => void;
  onClose: () => void;
  onSelectModel: (modelId: string | null) => void;
  onSubmit: () => void;
  providers: ReturnType<typeof useAIModalState>['providers'];
  selectedData: ReturnType<typeof useAIModalState>['selectedData'];
  selectedModelId: string | null;
  totalTokens: number;
}) {
  const disclosureHint = getAIModalDisclosureHint({
    availableModels,
    providers,
    selectedData,
    selectedModelId,
  });
  const submitTitle = hasSelectedData ? disclosureHint : translate('aiModal.selectDataRequired');
  const selectedModel = availableModels.find((candidate) => candidate.id === selectedModelId);
  const contextUsage = getAIContextUsage(totalTokens, selectedModel?.capabilities?.contextWindow);
  const contextWarning =
    contextUsage.status === 'exceeds'
      ? translate('aiModal.contextExceededWarning')
      : contextUsage.status === 'near'
        ? translate('aiModal.contextNearWarning')
        : null;

  return (
    <footer className="sniptale-ai-drawer-footer" data-ui="content.ai-drawer.footer">
      <div className="sniptale-ai-drawer-footer-model-row">
        <div className="sniptale-ai-modal-model-controls">
          <ModelSelector
            models={availableModels}
            providers={providers}
            selectedModelId={selectedModelId}
            onSelect={onSelectModel}
            onOpen={() => void modelSelection.retryConfiguration()}
            disabled={isLoading || modelSelection.selectionPending}
            loading={modelSelection.configuration === null && !modelSelection.configurationFailed}
            configurationFailed={modelSelection.configurationFailed}
          />
          <ProductActionButton
            tone="secondary"
            aria-label={translate('aiModal.openModelSettings')}
            className="sniptale-ai-modal-inline-settings"
            disabled={isLoading}
            onClick={(event) =>
              void openAIModalSettings({ section: 'ai-connections' }, event.nativeEvent)
            }
            title={translate('aiModal.openModelSettings')}
            type="button"
          >
            <Settings2 aria-hidden="true" size={14} />
          </ProductActionButton>
        </div>
        <AIModalTokenCounter contextUsage={contextUsage} contextWarning={contextWarning} />
      </div>

      {contextWarning ? (
        <p
          role="status"
          data-ui="content.ai-drawer.context-warning"
          data-context-status={contextUsage.status}
          className="m-0 flex items-start gap-1.5 text-[11px] leading-4"
          style={{
            color:
              contextUsage.status === 'exceeds'
                ? 'var(--sniptale-color-danger)'
                : 'var(--sniptale-color-warning)',
          }}
        >
          <AlertTriangle aria-hidden="true" size={13} className="mt-0.5 shrink-0" />
          <span>{contextWarning}</span>
        </p>
      ) : null}

      {!hasSelectedData && !isLoading ? (
        <p
          role="status"
          data-ui="content.ai-drawer.selection-required"
          className="m-0 text-[11px] leading-4"
          style={{ color: 'var(--sniptale-color-text-secondary)' }}
        >
          {translate('aiModal.selectDataRequired')}
        </p>
      ) : null}

      <div className="sniptale-ai-modal-footer-actions">
        <ProductActionButton disabled={isLoading} onClick={onClose} tone="secondary">
          {translate('aiModal.cancelButton')}
        </ProductActionButton>
        {isLoading ? (
          <ProductActionButton
            data-ui="content.ai-drawer.stop"
            disabled={!onCancelLoading}
            tone="secondary"
            {...(onCancelLoading === undefined ? {} : { onClick: onCancelLoading })}
          >
            <Square aria-hidden="true" size={13} />
            {translate('aiModal.waitingCancelButton')}
          </ProductActionButton>
        ) : (
          <ProductActionButton
            disabled={disabledSubmit}
            onClick={(event) => {
              if (requireTrustedAIModalInteraction(event)) onSubmit();
            }}
            title={submitTitle}
            tone="primary"
          >
            {translate(retry ? 'aiModal.retryRequest' : 'aiModal.submitShortcutTitle')}
          </ProductActionButton>
        )}
      </div>
    </footer>
  );
}

function getAIModalDisclosureHint({
  availableModels,
  providers,
  selectedData,
  selectedModelId,
}: {
  availableModels: ReturnType<typeof useAIModalState>['availableModels'];
  providers: ReturnType<typeof useAIModalState>['providers'];
  selectedData: string;
  selectedModelId: string | null;
}): string {
  const model = availableModels.find((candidate) => candidate.id === selectedModelId);
  const provider = providers.find((candidate) => candidate.id === model?.providerId);
  const destination =
    provider?.connectionType === 'chrome-built-in'
      ? translate('aiModal.disclosureLocalDestination')
      : (provider?.name ?? translate('aiModal.disclosureExternalDestination'));
  const summary = translate('aiModal.disclosureSummary')
    .replace(
      '{data}',
      selectedData
        ? translate('aiModal.disclosureSelectedData')
        : translate('aiModal.disclosureNoPageData')
    )
    .replace('{destination}', destination)
    .replace('{model}', model?.displayName ?? translate('aiModal.modelNotSelected'));
  return `${summary} ${translate('aiModal.disclosureHistory')}`;
}

function AIModalTokenCounter({
  contextUsage,
  contextWarning,
}: {
  contextUsage: AIContextUsage;
  contextWarning: string | null;
}) {
  const toneColor =
    contextUsage.status === 'exceeds'
      ? 'var(--sniptale-color-danger)'
      : contextUsage.status === 'near'
        ? 'var(--sniptale-color-warning)'
        : undefined;
  const label = formatAIContextUsageLabel(contextUsage, translate('aiModal.tokensSuffix'));
  const title = contextWarning ?? translate('aiModal.tokenEstimateHint');

  return (
    <div className="sniptale-ai-modal-footer-meta">
      <div
        className="sniptale-token-counter"
        data-ui="content.ai-drawer.token-usage"
        data-context-status={contextUsage.status}
        title={title}
      >
        <svg
          className="sniptale-ai-modal-token-icon"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          {...(toneColor ? { style: { color: toneColor } } : {})}
        >
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M7 7h10" />
          <path d="M7 12h10" />
          <path d="M7 17h4" />
        </svg>
        <span
          className="sniptale-ai-modal-token-text"
          {...(toneColor ? { style: { color: toneColor } } : {})}
        >
          {label}
        </span>
      </div>
    </div>
  );
}
