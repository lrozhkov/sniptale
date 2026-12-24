import { translate } from '../../../../../platform/i18n';
import {
  PromptTemplateEditor,
  type PromptTemplateEditorContainerProps,
} from '../../../../../features/prompt-templates/editor';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import {
  SettingsEditorDialog,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { TemplatesList } from './content.sections.tsx';
import type { TemplatesSectionContentProps } from './content.types.ts';

function renderSettingsTemplateEditorDrawer(props: PromptTemplateEditorContainerProps) {
  return (
    <SettingsEditorDialog
      width="480px"
      maxWidth="calc(100vw - 24px)"
      footerPlacement="content"
      onClose={props.onClose}
      closeDisabled={props.isLoading}
      closeOnBackdrop={false}
      hasUnsavedChanges={props.hasUnsavedChanges}
      headerCloseDisabled={props.isLoading}
      title={props.title}
      closeTitle={props.closeTitle}
    >
      {({ requestClose }) => (
        <>
          {props.children}
          {props.footer({ requestClose })}
        </>
      )}
    </SettingsEditorDialog>
  );
}

export function TemplatesSectionContent(props: TemplatesSectionContentProps) {
  return (
    <div className={settingsSectionClassName}>
      <TemplatesList
        error={props.isEditorOpen ? null : props.status.submitError}
        isBusy={props.status.isMutating}
        isLoading={props.status.isLoading}
        mutatingTemplateId={props.status.mutatingTemplateId}
        onDelete={props.templateLifecycle.requestDelete}
        onEdit={props.handleEditTemplate}
        onMove={props.templateLifecycle.move}
        onReset={props.templateLifecycle.restore}
        onToggle={props.templateLifecycle.setEnabled}
        onAdd={props.openNewTemplateEditor}
        templates={props.templates}
      />

      <PromptTemplateEditor
        isOpen={props.isEditorOpen}
        onClose={props.closeTemplateEditor}
        onSave={props.handleSaveTemplate}
        isLoading={props.status.isLoading || props.status.isMutating}
        renderContainer={renderSettingsTemplateEditorDrawer}
        submitError={props.status.submitError}
        {...(props.editingTemplate === undefined ? {} : { template: props.editingTemplate })}
      />

      <ProductConfirmDialog
        isOpen={props.confirmState.isOpen}
        title={
          props.confirmState.template?.isDefault
            ? translate('templates.section.deleteDefaultTitle')
            : translate('templates.section.deleteCustomTitle')
        }
        message={
          `${translate('templates.section.deleteMessagePrefix')} ` +
          `"${props.confirmState.template?.name}"` +
          `${translate('templates.section.deleteMessageSuffix')}`
        }
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        dialogClassName={settingsModalClassName}
        onConfirm={props.confirmDelete}
        onCancel={props.closeDeleteDialog}
        isLoading={props.status.isLoading || props.status.isMutating}
      />
    </div>
  );
}
