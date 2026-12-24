import { InformationDisclosure } from '../../../../../ui/compact-inspector-controls/disclosure';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { buildScenarioAiSystemPrompt } from '@sniptale/runtime-contracts/scenario-ai-operations';
import { translate } from '../../../../../platform/i18n';
import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { RotateCcw } from 'lucide-react';
import { SettingsGroup } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';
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
      <SettingsDraftTextarea
        label={translate(props.titleKey)}
        disabled={props.prompt.status.isSaving}
        rows={5}
        maxLength={
          props.titleKey === 'settings.aiProviders.audioTranscriptionPromptTitle' ? 10000 : 50000
        }
        value={props.prompt.value}
        onChange={(event) => props.prompt.setValue(event.currentTarget.value)}
      />
      {props.prompt.status.saveError ? (
        <div role="alert" className={settingsErrorClassName}>
          {props.prompt.status.saveError}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {props.prompt.status.canReset ? (
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className="w-auto gap-1.5"
            title={translate('settings.aiProviders.globalPromptResetButton')}
            disabled={props.prompt.status.isSaving}
            onClick={() => {
              void props.prompt.handleReset();
            }}
          >
            <RotateCcw aria-hidden="true" size={14} />
            <span>{translate('settings.aiProviders.globalPromptResetButton')}</span>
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
          {props.prompt.status.isSaving
            ? `${translate('common.states.saving')}...`
            : translate('common.actions.save')}
        </ProductActionButton>
      </div>
      {props.titleKey === 'settings.aiProviders.scenarioEditorPromptTitle' ? (
        <InformationDisclosure label={translate('settings.aiProviders.scenarioEditorFullPrompt')}>
          <ProductTextarea
            readOnly
            aria-label={translate('settings.aiProviders.scenarioEditorFullPrompt')}
            value={buildScenarioAiSystemPrompt(props.prompt.value)}
            rows={10}
            className="h-48 min-h-[8rem] max-h-[20rem] resize-y font-mono"
          />
        </InformationDisclosure>
      ) : null}
    </SettingsGroup>
  );
}
