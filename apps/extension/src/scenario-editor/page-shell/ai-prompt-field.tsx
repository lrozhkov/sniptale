import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, LayoutTemplate, Settings2 } from 'lucide-react';
import { SearchField } from '../../ui/compact-inspector-controls';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SCENARIO_EDITOR_AI_PAYLOAD_LIMITS } from '@sniptale/runtime-contracts/ai/payload-policy';
import { usePromptTemplates } from '../../features/prompt-templates/hooks/use-prompt-templates';
import { openSettingsPage } from '../../platform/navigation/extension-pages';
import type { Translate } from '../../platform/i18n';
import { GuideVoiceField } from './voice-field';

/** Reuses template lifecycle and field-bound dictation inside one compact instruction field. */
export function GuideAiPromptField({
  value,
  onChange,
  disabled,
  t,
}: {
  value: string;
  onChange(value: string): void;
  disabled: boolean;
  t: Translate;
}) {
  const templates = usePromptTemplates('scenario');
  const [navigationFailed, setNavigationFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const moreId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const enabled = templates.templates.filter((template) => template.enabled !== false);
  const locked = disabled || templates.isLoading || templates.isMutating;
  const needle = query.trim().toLocaleLowerCase();
  const matches = enabled.filter((template) => template.name.toLocaleLowerCase().includes(needle));
  const insert = (template: (typeof enabled)[number]) => {
    onChange(template.content.slice(0, SCENARIO_EDITOR_AI_PAYLOAD_LIMITS.maxInstructionChars));
    setExpanded(false);
    setQuery('');
    prompt.current?.querySelector('textarea')?.focus({ preventScroll: true });
    void templates.selectTemplate(template).catch(() => {});
  };
  const handleEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!expanded || event.defaultPrevented || event.key !== 'Escape') return;
    if (
      !moreButton.current?.contains(event.target instanceof Node ? event.target : null) &&
      !(event.target instanceof Element && event.target.closest('.guide-ai-prompt-more'))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    setExpanded(false);
    setQuery('');
    moreButton.current?.focus();
  };
  return (
    <div ref={prompt} className="guide-ai-prompt" onKeyDown={handleEscape}>
      <div className="guide-ai-prompt-input">
        <GuideVoiceField
          aria-label={t('scenario.editor.guideAiInstruction')}
          value={value}
          onValueChange={onChange}
          disabled={disabled}
          placeholder={t('scenario.editor.guideAiInstruction')}
          rows={4}
          maxLength={SCENARIO_EDITOR_AI_PAYLOAD_LIMITS.maxInstructionChars}
        />
      </div>
      <div
        className="guide-ai-prompt-templates"
        role="group"
        aria-label={t('aiModal.templatesLabel')}
      >
        {enabled.length > 0 && (
          <ContentToolbarButton
            ref={moreButton}
            className="guide-ai-chip"
            title={t('aiModal.templatesLabel')}
            aria-expanded={expanded}
            aria-controls={moreId}
            disabled={locked}
            onClick={() => {
              setExpanded(!expanded);
              setQuery('');
            }}
          >
            <LayoutTemplate size={14} aria-hidden="true" />
            <span>{t('aiModal.templatesLabel')}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </ContentToolbarButton>
        )}
        <ContentToolbarButton
          tone="utility"
          className="guide-ai-prompt-settings"
          disabled={disabled}
          title={t('aiModal.openPromptTemplatesSettings')}
          onClick={() => {
            setNavigationFailed(false);
            void openSettingsPage({
              route: { section: 'ai-prompts', view: 'scenario-templates' },
            }).catch(() => setNavigationFailed(true));
          }}
        >
          <Settings2 size={14} aria-hidden="true" />
        </ContentToolbarButton>
      </div>
      {enabled.length > 0 && (
        <div id={moreId} className="guide-ai-prompt-more" hidden={!expanded}>
          {enabled.length > 4 && (
            <SearchField
              label={t('scenario.editor.guideAiSearchPrompts')}
              placeholder={t('scenario.editor.guideAiSearchPrompts')}
              value={query}
              disabled={locked}
              onChange={setQuery}
            />
          )}
          <div className="guide-ai-prompt-list">
            {matches.map((template) => (
              <ContentToolbarButton
                key={template.id}
                className="guide-ai-prompt-item"
                disabled={locked}
                onClick={() => insert(template)}
              >
                <span>{template.name}</span>
              </ContentToolbarButton>
            ))}
            {!matches.length && (
              <small role="status">{t('scenario.editor.guideAiNoPrompts')}</small>
            )}
          </div>
        </div>
      )}
      {templates.error && <p role="alert">{templates.error}</p>}
      {navigationFailed && <p role="alert">{t('aiModal.openSettingsFailed')}</p>}
    </div>
  );
}
