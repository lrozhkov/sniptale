import { StepBadgePresetEditor as SharedStepBadgePresetEditor } from '../../../../../ui/highlighter-preset-editor/step-badge';
import { SettingsPresetEditorDrawer } from '../preset-editor-drawer';
import type { StepBadgePresetCatalogController } from './types';

export function StepBadgePresetEditor({
  controller,
}: {
  controller: StepBadgePresetCatalogController;
}) {
  const preset =
    controller.editor.preset ??
    controller.catalog?.presets.find((item) => item.id === controller.catalog?.defaultPresetId) ??
    controller.catalog?.presets[0];
  if (!preset) return null;
  return (
    <SharedStepBadgePresetEditor
      dialogContainer={SettingsPresetEditorDrawer}
      isNew={!controller.editor.preset}
      isOpen={controller.editor.isOpen}
      isSaving={controller.isSaving}
      onClose={controller.actions.closeEditor}
      {...(controller.editor.preset && preset.origin === 'system' && preset.customized === true
        ? {
            onReset: async () => {
              await controller.actions.reset(preset.id);
              controller.actions.closeEditor();
            },
          }
        : {})}
      onSave={controller.actions.save}
      preset={preset}
    />
  );
}
