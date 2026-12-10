import { translate } from '../../../../../../platform/i18n';
import type { SavePreset, SettingsPatch } from '../../../../../../contracts/settings';
import { toast } from '@sniptale/ui/product-feedback/toast-service';
import { sanitizePresetPathInput } from '@sniptale/foundation/utils/preset-path';
import type { SavePresetsDialogState, SavePresetsSyncState } from '../../state/types';

export function createSavePresetAction(
  sync: SavePresetsSyncState,
  dialogState: SavePresetsDialogState,
  persistSettings: (partialSettings: SettingsPatch) => Promise<void>
) {
  return async (name: string, path: string, enabled: boolean) => {
    const sanitizedPath = sanitizePresetPathInput(path);

    if (!name.trim()) {
      toast.error(translate('savePresets.messages.nameRequired'));
      return;
    }

    const previousPresets = sync.presets;
    const createdPreset: SavePreset | null = dialogState.editingPreset
      ? null
      : {
          id: crypto.randomUUID(),
          enabled,
          name: name.trim(),
          order: sync.presets.length,
          path: sanitizedPath || 'Screenshots',
        };
    const nextPresets = dialogState.editingPreset
      ? sync.presets.map((preset) =>
          preset.id === dialogState.editingPreset?.id
            ? { ...preset, name: name.trim(), path: sanitizedPath || preset.path, enabled }
            : preset
        )
      : [...sync.presets, createdPreset!];
    const targetField = createdPreset ? dialogState.targetDefaultField : undefined;
    const patch: SettingsPatch =
      targetField && createdPreset
        ? { presets: nextPresets, [targetField]: createdPreset.id }
        : { presets: nextPresets };

    sync.setPresets(nextPresets);
    try {
      await persistSettings(patch);
    } catch (error) {
      sync.setPresets(previousPresets);
      throw error;
    }
    if (createdPreset && targetField === 'defaultImagePresetId') {
      sync.setDefaultImagePresetId(createdPreset.id);
    } else if (createdPreset && targetField === 'defaultVideoPresetId') {
      sync.setDefaultVideoPresetId(createdPreset.id);
    } else if (createdPreset && targetField === 'defaultExportPresetId') {
      sync.setDefaultExportPresetId(createdPreset.id);
    }
    toast.success(
      translate(
        dialogState.editingPreset
          ? 'savePresets.messages.presetUpdated'
          : 'savePresets.messages.presetCreated'
      )
    );
    dialogState.closeEditor();
  };
}
