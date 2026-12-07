import { InformationDisclosure } from '../../../../../ui/compact-inspector-controls/disclosure';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { buildScenarioAiSystemPrompt } from '@sniptale/runtime-contracts/scenario-ai-operations';
import { translate } from '../../../../../platform/i18n';
import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { RotateCcw } from 'lucide-react';
import { SettingsGroup } from '../../../../section-surface';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';
import { settingsModalFieldSurfaceClassName } from '../../../../section-surface/panel-controls';
import type { AiProvidersPromptViewState } from '../state/types';

interface AiProvidersPromptCardProps {
  descriptionKey:
    | 'settings.aiProviders.audioTranscriptionPromptDescription'
    | 'settings.aiProviders.globalPromptDescription'
    | 'settings.aiProviders.scenarioEditorPromptDescription';
  prompt: AiProvidersPromptViewState;
  titleKey:
    | 'settings.aiProviders.audioTranscriptionPromptTitle'
    | 'settings.aiProviders.globalPromptTitle'
    | 'settings.aiProviders.scenarioEditorPromptTitle';
}

export function AIProvidersPromptCard(props: AiProvidersPromptCardProps) {
  return (
    <SettingsGroup title={translate(props.titleKey)} description={translate(props.descriptionKey)}>
      <div className={`${settingsModalFieldSurfaceClassName} px-2 pt-1`}>
        <SettingsDraftTextarea
          label={translate(props.titleKey)}
          rows={6}
          maxLength={
            props.titleKey === 'settings.aiProviders.audioTranscriptionPromptTitle' ? 10000 : 50000
          }
          value={props.prompt.value}
          onChange={(event) => props.prompt.setValue(event.currentTarget.value)}
        />
        {props.titleKey === 'settings.aiProviders.scenarioEditorPromptTitle' && (
          <div className="mt-2">
            <InformationDisclosure
              label={translate('settings.aiProviders.scenarioEditorFullPrompt')}
            >
              <ProductTextarea
                readOnly
                aria-label={translate('settings.aiProviders.scenarioEditorFullPrompt')}
                value={buildScenarioAiSystemPrompt(props.prompt.value)}
                rows={12}
                style={{ height: '20rem', resize: 'vertical' }}
                className="font-mono"
              />
            </InformationDisclosure>
          </div>
        )}
        <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
          {props.prompt.status.canReset ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              aria-label={translate('settings.aiProviders.globalPromptResetButton')}
              title={translate('settings.aiProviders.globalPromptResetButton')}
              disabled={props.prompt.status.isSaving}
              onClick={() => {
                void props.prompt.handleReset();
              }}
            >
              <RotateCcw aria-hidden="true" size={14} />
            </ProductActionButton>
          ) : null}
          <ProductActionButton
            compact
            tone="primary"
            type="button"
            disabled={props.prompt.status.isSaving || !props.prompt.status.isDirty}
            onClick={() => {
              void props.prompt.handleSave();
            }}
          >
            {translate('common.actions.save')}
          </ProductActionButton>
        </div>
        {props.prompt.status.saveError ? (
          <p role="alert" className="mt-2 text-xs leading-4 text-[var(--sniptale-color-danger)]">
            {props.prompt.status.saveError}
          </p>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
