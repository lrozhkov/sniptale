import { FileText, Settings2 } from 'lucide-react';
import { useState } from 'react';

import type { PromptTemplate } from '../../../../../contracts/settings';
import { translate } from '../../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { openAIModalSettings } from './settings-navigation';
import { TextWithOverflowHint } from '../../../../../ui/compact-inspector-controls/overflow-hint';

function getTemplatePreview(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  return normalized.length > 240 ? `${normalized.slice(0, 237)}…` : normalized;
}

export function AIModalPromptTemplatePicker(props: {
  placement?: 'field' | 'inline';
  prompt?: string;
  disabled: boolean;
  isLoading: boolean;
  onSelectTemplate: (template: PromptTemplate) => Promise<void>;
  templates: PromptTemplate[];
}) {
  const enabledTemplates = props.templates.filter((template) => template.enabled !== false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const matchingTemplates = enabledTemplates.filter(
    (template) => template.content === props.prompt
  );
  const selected =
    matchingTemplates.find((template) => template.id === selectedId) ??
    (matchingTemplates.length === 1 ? matchingTemplates[0] : undefined);
  const label = [translate('aiModal.templatesLabel'), selected?.name].filter(Boolean).join(': ');

  return (
    <div
      className="sniptale-ai-modal-template-picker"
      style={props.placement === 'inline' ? { position: 'static', maxWidth: 'none' } : undefined}
    >
      <div className="sniptale-ai-template-trigger-wrap">
        <ProductSelect
          aria-label={label}
          title={label}
          className="sniptale-ai-template-icon-trigger"
          menuWidth={300}
          containerClassName={'sniptale-ai-template-icon-select'}
          controlSize="sm"
          dataUi="ai-modal.template-picker"
          disabled={props.disabled || props.isLoading || enabledTemplates.length === 0}
          menuClassName="sniptale-ai-modal-template-menu sniptale-ai-template-menu-adopted"
          menuScrollable
          searchable
          searchPlaceholder={translate('aiModal.templateSearchPlaceholder')}
          searchEmptyLabel={translate('aiModal.templateSearchEmpty')}
          onChange={(templateId) => {
            const template = enabledTemplates.find((candidate) => candidate.id === templateId);
            if (template) {
              setSelectedId(template.id);
              void props.onSelectTemplate(template);
            }
          }}
          options={enabledTemplates.map((template) => ({
            description: getTemplatePreview(template.content),
            label: template.name,
            renderMenuLabel: (label, className) => (
              <TextWithOverflowHint text={label} className={className} includeVertical />
            ),
            value: template.id,
          }))}
          placeholder={
            props.isLoading
              ? translate('aiModal.templatesLoadingCompact')
              : translate('aiModal.chooseTemplate')
          }
          value={selected?.id ?? ''}
        />
        <FileText size={14} aria-hidden="true" className="sniptale-ai-template-trigger-icon" />
        {selected ? (
          <span aria-hidden="true" className="sniptale-ai-template-selected-dot" />
        ) : null}
      </div>
      <ProductActionButton
        tone="secondary"
        aria-label={translate('aiModal.openPromptTemplatesSettings')}
        className="sniptale-ai-modal-inline-settings"
        disabled={props.disabled}
        onClick={(event) => void openAIModalSettings({ section: 'ai-prompts' }, event.nativeEvent)}
        title={translate('aiModal.openPromptTemplatesSettings')}
        type="button"
      >
        <Settings2 aria-hidden="true" size={14} />
      </ProductActionButton>
    </div>
  );
}
