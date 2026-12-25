import { ProductModalBody } from '@sniptale/ui/product-modal';
import { SavePresetEditorActions } from './actions';
import { resolveSavePresetEditorTitle } from './copy';
import { SavePresetEditorFields } from './fields';
import { useSavePresetEditorState } from './state';
import type { SavePresetEditorModalProps } from './types';
import { SettingsEditorDialog } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import { translate } from '../../../../../platform/i18n';

/**
 * Centered dialog editor for a single save preset.
 */
export function SavePresetEditorModal(props: SavePresetEditorModalProps) {
  const state = useSavePresetEditorState(props);
  const close = () => {
    if (!state.saving) props.onClose();
  };
  const hasUnsavedChanges =
    state.name !== (props.preset?.name ?? '') ||
    state.path !== (props.preset?.path ?? '') ||
    state.enabled !== (props.preset?.enabled ?? true);

  return (
    <SettingsEditorDialog
      isOpen
      onClose={close}
      closeDisabled={state.saving}
      footerPlacement="content"
      hasUnsavedChanges={hasUnsavedChanges}
      width="520px"
      title={resolveSavePresetEditorTitle(props.preset)}
    >
      {({ requestClose }) => (
        <form onSubmit={state.handleSubmit} className="contents">
          <ProductModalBody compact className="sniptale-settings-form">
            <SavePresetEditorFields
              enabled={state.enabled}
              name={state.name}
              path={state.path}
              setEnabled={state.setEnabled}
              setName={state.setName}
              setPath={state.setPath}
            />
            {state.saveFailed ? (
              <p role="alert" className={`${settingsErrorClassName} mt-3`}>
                {translate('savePresets.editor.saveFailed')}
              </p>
            ) : null}
          </ProductModalBody>
          <SavePresetEditorActions
            disabled={state.isSubmitDisabled}
            onClose={requestClose}
            saving={state.saving}
            {...(props.preset === undefined ? {} : { preset: props.preset })}
          />
        </form>
      )}
    </SettingsEditorDialog>
  );
}
