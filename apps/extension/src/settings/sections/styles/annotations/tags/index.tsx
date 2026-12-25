import { useState } from 'react';
import { ANNOTATION_TEMPLATE_TAG_LIMITS } from '@sniptale/runtime-contracts/highlighter/annotation-template-tags';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { translate } from '../../../../../platform/i18n';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { AnnotationTemplateTagEditor, type AnnotationTemplateTagEditorState } from './editor';
import { useAnnotationTemplateTagsController } from './controller';
import { getAnnotationTemplateTagDisplayName } from '../../../../../ui/annotation-template-query';

export function AnnotationTemplateTagsSettings() {
  const controller = useAnnotationTemplateTagsController();
  const [editor, setEditor] = useState<AnnotationTemplateTagEditorState>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [mutating, setMutating] = useState(false);
  const isReady = !controller.isLoading && !controller.error;
  const items: readonly SettingsCollectionItem[] = controller.state.tags.map((tag) => ({
    id: tag.id,
    title: getAnnotationTemplateTagDisplayName(tag),
    meta: translate('highlighter.templateTags.usage').replace(
      '{count}',
      String(controller.usage.get(tag.id) ?? 0)
    ),
    busy: mutating,
    isBuiltIn: tag.origin === 'system',
    capabilities: {
      delete: tag.origin !== 'system',
      edit: true,
      reset: tag.origin === 'system' && tag.customized === true,
    },
    actionLabels: { reset: translate('highlighter.templateTags.reset') },
  }));
  const tagsById = new Map(controller.state.tags.map((tag) => [tag.id, tag]));
  const resetTag = async (tagId: string) => {
    if (mutating) return;
    setMutating(true);
    try {
      await controller.actions.reset(tagId);
    } finally {
      setMutating(false);
    }
  };
  const onAction = (action: SettingsCollectionAction) => {
    const tag = tagsById.get(action.itemId);
    if (!tag) return;
    if (action.type === 'edit') setEditor({ mode: 'edit', tag });
    if (action.type === 'delete') {
      setDeleting({ id: tag.id, name: getAnnotationTemplateTagDisplayName(tag) });
    }
    if (action.type === 'reset') void resetTag(tag.id);
  };
  const deleteTag = async () => {
    if (!deleting || mutating) return;
    setMutating(true);
    try {
      const deleted = await controller.actions.delete(deleting.id);
      if (deleted) setDeleting(null);
    } finally {
      setMutating(false);
    }
  };

  const systemTagCount = controller.state.tags.filter((tag) => tag.origin === 'system').length;
  const customTagCount = controller.state.tags.length - systemTagCount;
  const maxCustomTags = Math.max(0, ANNOTATION_TEMPLATE_TAG_LIMITS.maximumTags - systemTagCount);
  const isAtLimit = controller.state.tags.length >= ANNOTATION_TEMPLATE_TAG_LIMITS.maximumTags;
  const countLabel = translate('highlighter.templateTags.count')
    .replace('{count}', String(customTagCount))
    .replace('{max}', String(maxCustomTags));

  return (
    <section className={settingsSectionClassName} data-ui="settings.annotations.tags">
      <SettingsCollection
        {...(isReady
          ? {
              addAction: {
                disabled: isAtLimit || mutating,
                label: translate('highlighter.templateTags.add'),
                onInvoke: () => setEditor({ mode: 'create' }),
              },
              toolbarControls: (
                <span
                  role="status"
                  className={[
                    'text-[12px] leading-4 font-normal tabular-nums',
                    isAtLimit
                      ? 'text-[var(--sniptale-color-text-warning)]'
                      : 'text-[var(--sniptale-color-text-secondary)]',
                  ].join(' ')}
                >
                  {countLabel}
                </span>
              ),
            }
          : {})}
        ariaLabel={translate('highlighter.templateTags.title')}
        emptyState={translate('highlighter.templateTags.assignmentEmpty')}
        errorState={translate('highlighter.templateTags.loadError')}
        items={items}
        onAction={onAction}
        state={controller.isLoading ? 'loading' : controller.error ? 'error' : 'ready'}
      />
      <AnnotationTemplateTagEditor
        controller={controller}
        editor={editor}
        onClose={() => setEditor(null)}
      />
      <ProductConfirmDialog
        cancelText={translate('common.actions.cancel')}
        confirmText={translate('highlighter.templateTags.delete')}
        dialogClassName={settingsModalClassName}
        isLoading={mutating}
        isOpen={deleting !== null}
        message={translate('highlighter.templateTags.deleteDescription')}
        onCancel={() => {
          if (!mutating) setDeleting(null);
        }}
        onConfirm={deleteTag}
        title={
          deleting
            ? `${translate('highlighter.templateTags.deleteTitle')} (${deleting.name})`
            : translate('highlighter.templateTags.deleteTitle')
        }
      />
    </section>
  );
}
