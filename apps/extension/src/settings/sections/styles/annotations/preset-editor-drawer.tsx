import { SettingsEditorDialog } from '../../../section-surface';
import type { PresetEditorDialogContainerProps } from '../../../../ui/highlighter-preset-editor/dialog-container';

/** Renders shared annotation preset editors inside the right-edge settings drawer. */
export function SettingsPresetEditorDrawer({
  children,
  closeDisabled,
  dialogClassName,
  hasUnsavedChanges,
  onClose,
  title,
  width,
}: PresetEditorDialogContainerProps) {
  return (
    <SettingsEditorDialog
      isOpen
      onClose={onClose}
      closeDisabled={closeDisabled ?? false}
      hasUnsavedChanges={hasUnsavedChanges ?? false}
      title={title}
      {...(dialogClassName ? { dialogClassName } : {})}
      {...(width !== undefined ? { width } : {})}
    >
      {typeof children === 'function' ? ({ requestClose }) => children({ requestClose }) : children}
    </SettingsEditorDialog>
  );
}
