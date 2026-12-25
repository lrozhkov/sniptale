import { useRef, useState } from 'react';
import { FileText, Settings2 } from 'lucide-react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { SCENARIO_EDITOR_AI_PAYLOAD_LIMITS } from '@sniptale/runtime-contracts/ai/payload-policy';
import { usePromptTemplates } from '../../features/prompt-templates/hooks/use-prompt-templates';
import { openSettingsPage } from '../../platform/navigation/extension-pages';
import type { Translate } from '../../platform/i18n';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { GuideVoiceField } from './voice-field';

function clipInstruction(content: string): string {
  return content.slice(0, SCENARIO_EDITOR_AI_PAYLOAD_LIMITS.maxInstructionChars);
}

function getTemplatePreview(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  return normalized.length > 240 ? `${normalized.slice(0, 237)}…` : normalized;
}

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const enabled = templates.templates.filter((template) => template.enabled !== false);
  const locked = disabled || templates.isLoading || templates.isMutating;
  const matching = enabled.filter((template) => clipInstruction(template.content) === value);
  const selected =
    matching.find((template) => template.id === selectedId) ??
    (matching.length === 1 ? matching[0] : undefined);
  const label = [t('aiModal.templatesLabel'), selected?.name].filter(Boolean).join(': ');
  const insert = (template: (typeof enabled)[number]) => {
    setSelectedId(template.id);
    onChange(clipInstruction(template.content));
    prompt.current?.querySelector('textarea')?.focus({ preventScroll: true });
    void templates.selectTemplate(template).catch(() => {});
  };
  const openSettings = () => {
    setNavigationFailed(false);
    void openSettingsPage({
      route: { section: 'ai-prompts', view: 'scenario-templates' },
    }).catch(() => setNavigationFailed(true));
  };
  return (
    <div ref={prompt} className="guide-ai-prompt">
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
        <div
          className="guide-ai-prompt-templates"
          role="group"
          aria-label={t('aiModal.templatesLabel')}
        >
          <ProductSelect
            aria-label={label}
            title={label}
            className="guide-ai-prompt-trigger"
            containerClassName="guide-ai-prompt-select"
            menuClassName="guide-ai-prompt-menu"
            controlSize="sm"
            dataUi="scenario-editor.ai-template-picker"
            disabled={locked}
            menuWidth={300}
            menuScrollable
            searchable
            restoreFocusOnSelect={false}
            searchAction={{
              label: t('aiModal.openPromptTemplatesSettings'),
              icon: <Settings2 size={14} aria-hidden="true" />,
              onClick: openSettings,
            }}
            searchAriaLabel={t('scenario.editor.guideAiSearchPrompts')}
            searchPlaceholder={t('scenario.editor.guideAiSearchPrompts')}
            searchEmptyLabel={t('scenario.editor.guideAiNoPrompts')}
            placeholder={
              templates.isLoading
                ? t('aiModal.templatesLoadingCompact')
                : t('aiModal.chooseTemplate')
            }
            value={selected?.id ?? ''}
            options={(templates.isLoading ? [] : enabled).map((template) => ({
              value: template.id,
              label: template.name,
              description: getTemplatePreview(template.content),
              renderMenuLabel: (optionLabel, className) => (
                <TextWithOverflowHint text={optionLabel} className={className} includeVertical />
              ),
            }))}
            onChange={(templateId) => {
              const template = enabled.find((candidate) => candidate.id === templateId);
              if (template) insert(template);
            }}
          />
          <FileText size={14} aria-hidden="true" className="guide-ai-prompt-trigger-icon" />
          {selected ? <span aria-hidden="true" className="guide-ai-prompt-selected-dot" /> : null}
        </div>
      </div>
      {templates.error && <p role="alert">{templates.error}</p>}
      {navigationFailed && <p role="alert">{t('aiModal.openSettingsFailed')}</p>}
    </div>
  );
}
