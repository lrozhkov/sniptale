import { MessageSquare } from 'lucide-react';

import { translate } from '../../../../../platform/i18n';
import type { PromptTemplate } from '../../../../../contracts/settings';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';

function EmptyState() {
  return (
    <div className="space-y-1">
      <MessageSquare
        size={24}
        aria-hidden="true"
        className="mx-auto mb-2 text-[var(--sniptale-color-text-dim)]"
      />
      <p className="text-[13px] font-medium leading-[18px] text-[var(--sniptale-color-text-primary)]">
        {translate('templates.section.emptyTitle')}
      </p>
      <p className="text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
        {translate('templates.section.emptyDescription')}
      </p>
    </div>
  );
}

export function TemplatesList(props: {
  error?: string | null;
  isBusy: boolean;
  isLoading: boolean;
  mutatingTemplateId: string | null;
  onDelete: (template: PromptTemplate) => void;
  onEdit: (template: PromptTemplate) => void;
  onMove: (itemId: string, beforeItemId: string | null) => Promise<void>;
  onReset: (templateId: string) => void;
  onToggle: (templateId: string, enabled: boolean) => void;
  onAdd: () => void;
  templates: PromptTemplate[];
}) {
  const items: readonly SettingsCollectionItem[] = props.templates.map((template) => ({
    id: template.id,
    title: template.name,
    meta: template.content,
    enabled: template.enabled !== false,
    busy: props.mutatingTemplateId === template.id,
    capabilities: {
      edit: true,
      delete: template.isDefault !== true,
      reorder: true,
      reset: template.isDefault === true && template.customized === true,
      toggle: true,
    },
    actionLabels: {
      reset: translate('templates.section.restoreAction'),
    },
  }));
  const byId = new Map(props.templates.map((template) => [template.id, template]));
  const onAction = (action: SettingsCollectionAction) => {
    const template = byId.get(action.itemId);
    if (!template) return;
    if (action.type === 'edit') props.onEdit(template);
    if (action.type === 'delete') props.onDelete(template);
    if (action.type === 'reset') props.onReset(template.id);
    if (action.type === 'toggle') props.onToggle(template.id, action.nextChecked);
  };
  const onMove = (intent: SettingsCollectionMoveIntent) => {
    return props.onMove(intent.itemId, intent.beforeItemId);
  };
  const collectionState = props.isLoading
    ? 'loading'
    : props.templates.length === 0 && props.error
      ? 'error'
      : 'ready';
  return (
    <SettingsCollection
      ariaLabel={translate('templates.section.savedLabel')}
      title={translate('templates.section.savedLabel')}
      items={items}
      state={collectionState}
      emptyState={<EmptyState />}
      errorState={props.error ?? undefined}
      addAction={{
        label: translate('templates.section.addButton'),
        disabled: props.isLoading || props.isBusy,
        onInvoke: props.onAdd,
      }}
      onAction={onAction}
      onMove={onMove}
    />
  );
}
