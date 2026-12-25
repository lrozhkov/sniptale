import { settingsErrorClassName } from '../../../section-surface/classes';
import { DelayedSettingsCenteredLoadingState } from '../../../section-surface/loading-state';
import { translate } from '../../../../platform/i18n';
import { SettingsSubpageTabs, settingsSectionClassName } from '../../../section-surface';
import { useAiPromptsController } from './controller';
import { AiPromptsContent } from './surface/content';
import { TemplatesSection } from './templates';

function PromptsSubpage() {
  const state = useAiPromptsController();
  if (state.isLoading) return <DelayedSettingsCenteredLoadingState />;
  return state.error ? (
    <div role="alert" className={settingsErrorClassName}>
      {translate('common.states.error')}
      {translate('settings.aiProviders.loadErrorSuffix')}
    </div>
  ) : (
    <AiPromptsContent prompts={state.prompts} />
  );
}

export function AIPromptsSection(props: { onViewChange?: (view: string) => void; view?: string }) {
  const view =
    props.view === 'prompts' || props.view === 'scenario-templates' ? props.view : 'templates';
  return (
    <div className={settingsSectionClassName}>
      <SettingsSubpageTabs
        activeId={view}
        ariaLabel={translate('settings.navigation.aiPrompts')}
        items={[
          { id: 'templates', label: translate('scenario.editor.guidePageTemplates') },
          { id: 'scenario-templates', label: translate('scenario.editor.guideScenarioTemplates') },
          { id: 'prompts', label: translate('settings.navigation.views.prompts') },
        ]}
        onChange={props.onViewChange}
      />
      {view === 'prompts' ? (
        <PromptsSubpage />
      ) : (
        <TemplatesSection key={view} scope={view === 'scenario-templates' ? 'scenario' : 'page'} />
      )}
    </div>
  );
}
