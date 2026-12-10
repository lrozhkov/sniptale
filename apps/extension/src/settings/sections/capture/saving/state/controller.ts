import { buildSavePresetsViewModel, createSavePresetsActions } from '../actions';
import type { SavePreset } from '../../../../../contracts/settings';
import {
  createDefaultPresetHandlers,
  createSavePresetsMutators,
  createSavePresetsState,
  shouldConfirmDelete,
} from '.';
import { useSavePresetDialogs } from '../actions/dialogs';
import { useSavePresetsSync } from '../actions/sync';

function resolveSavePresetsDialogState(dialogState: ReturnType<typeof useSavePresetDialogs>) {
  return {
    closeDeleteDialog: dialogState.closeDeleteDialog,
    closeEditor: dialogState.closeEditor,
    confirmDelete: dialogState.confirmDelete,
    isEditorOpen: dialogState.isEditorOpen,
    openEditor: dialogState.openEditor,
    openEditorForDefaultField: dialogState.openEditorForDefaultField,
    setConfirmDelete: dialogState.setConfirmDelete,
    setEditingPreset: dialogState.setEditingPreset,
    setIsEditorOpen: dialogState.setIsEditorOpen,
    ...(dialogState.editingPreset === undefined
      ? {}
      : { editingPreset: dialogState.editingPreset }),
    ...(dialogState.targetDefaultField === undefined
      ? {}
      : { targetDefaultField: dialogState.targetDefaultField }),
  };
}

export function useSavePresetsSection() {
  const sync = useSavePresetsSync();
  const dialogState = useSavePresetDialogs();
  const resolvedDialogState = resolveSavePresetsDialogState(dialogState);
  const actions = createSavePresetsActions(sync, resolvedDialogState);
  const viewModel = buildSavePresetsViewModel(sync);
  const defaultPresetHandlers = createDefaultPresetHandlers(sync, actions);
  const savePresetsState = createSavePresetsState(sync, resolvedDialogState, viewModel);
  const savePresetsMutators = createSavePresetsMutators(resolvedDialogState);

  const handleDeletePreset = (preset: SavePreset) => {
    actions.handleDeletePreset(preset);

    if (shouldConfirmDelete(preset, sync)) {
      dialogState.setConfirmDelete(preset);
    }
  };

  return {
    ...savePresetsState,
    ...savePresetsMutators,
    confirmDeletePreset: actions.confirmDeletePreset,
    handleCaptureActionChange: actions.handleCaptureActionChange,
    ...defaultPresetHandlers,
    handleDeletePreset,
    handleMoveBefore: actions.handleMoveBefore,
    handleSavePreset: actions.handleSavePreset,
    handleTogglePresetEnabled: actions.handleTogglePresetEnabled,
  };
}
