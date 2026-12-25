import { translate } from '../../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalFooter } from '@sniptale/ui/product-modal';
import { SettingsEditorDialog } from '../../../../section-surface';

type AiProvidersFormModalLayoutProps = {
  children: React.ReactNode;
  hasUnsavedChanges?: boolean;
  isEditing: boolean;
  isSaving: boolean;
  mode: 'model' | 'provider';
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
};

function resolveAiProvidersSubmitLabel(isEditing: boolean, isSaving: boolean) {
  if (isSaving) {
    return `${translate('common.states.saving')}...`;
  }

  return isEditing ? translate('common.actions.save') : translate('common.actions.add');
}

export function AiProvidersFormModalLayout(props: AiProvidersFormModalLayoutProps) {
  const blockDismiss = props.isSaving;
  const close = () => {
    if (!blockDismiss) props.onClose();
  };
  return (
    <SettingsEditorDialog
      width="460px"
      maxWidth="calc(100vw - 24px)"
      footerPlacement="content"
      closeOnBackdrop={false}
      onClose={close}
      closeDisabled={blockDismiss}
      hasUnsavedChanges={props.hasUnsavedChanges ?? false}
      headerCloseDisabled={props.isSaving}
      title={resolveAiProvidersModalTitle(props.mode, props.isEditing)}
      closeTitle={`${translate('common.actions.close')} (Escape)`}
    >
      {({ requestClose }) => (
        <>
          {props.children}

          <ProductModalFooter compact>
            <ProductActionButton
              compact
              onClick={requestClose}
              tone="secondary"
              disabled={props.isSaving}
            >
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              type="submit"
              compact
              onClick={props.onSubmit}
              tone="primary"
              disabled={props.isSaving}
            >
              {resolveAiProvidersSubmitLabel(props.isEditing, props.isSaving)}
            </ProductActionButton>
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}

function resolveAiProvidersModalTitle(mode: 'model' | 'provider', isEditing: boolean) {
  if (mode === 'provider') {
    return isEditing
      ? translate('settings.aiProviders.providerModalEditTitle')
      : translate('settings.aiProviders.providerModalNewTitle');
  }

  return isEditing
    ? translate('settings.aiProviders.modelModalEditTitle')
    : translate('settings.aiProviders.modelModalNewTitle');
}
