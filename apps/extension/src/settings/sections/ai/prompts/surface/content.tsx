import { settingsSectionClassName } from '../../../../section-surface';
import type { AiProvidersPromptsState } from '../state/types';
import { AIProvidersPromptCard } from './prompt-card';

export function AiPromptsContent(props: { prompts: AiProvidersPromptsState }) {
  return (
    <div className={`${settingsSectionClassName} w-full max-w-[680px]`}>
      <div className="space-y-4">
        <AIProvidersPromptCard
          prompt={props.prompts.global}
          descriptionKey="settings.aiProviders.globalPromptDescription"
          titleKey="settings.aiProviders.globalPromptTitle"
        />
        <AIProvidersPromptCard
          prompt={props.prompts.scenarioEditor}
          descriptionKey="settings.aiProviders.scenarioEditorPromptDescription"
          titleKey="settings.aiProviders.scenarioEditorPromptTitle"
        />
        <AIProvidersPromptCard
          prompt={props.prompts.audioTranscription}
          descriptionKey="settings.aiProviders.audioTranscriptionPromptDescription"
          titleKey="settings.aiProviders.audioTranscriptionPromptTitle"
        />
      </div>
    </div>
  );
}
