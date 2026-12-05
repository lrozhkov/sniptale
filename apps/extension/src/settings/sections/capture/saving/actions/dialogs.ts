import { useRef, useState } from 'react';

import type { SavePreset } from '../../../../../contracts/settings';
import type { SavePresetDefaultField } from '../state/types';

export function useSavePresetDialogs() {
  const [editingPreset, setEditingPreset] = useState<SavePreset | undefined>(undefined);
  const [targetDefaultField, setTargetDefaultField] = useState<SavePresetDefaultField | undefined>(
    undefined
  );
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<SavePreset | null>(null);
  const editorOpenRef = useRef(false);

  const setEditorOpenState = (open: boolean) => {
    editorOpenRef.current = open;
    setIsEditorOpen(open);
  };

  return {
    closeDeleteDialog: () => setConfirmDelete(null),
    closeEditor: () => {
      setEditorOpenState(false);
      setEditingPreset(undefined);
      setTargetDefaultField(undefined);
    },
    confirmDelete,
    editingPreset,
    isEditorOpen,
    openEditor: (preset?: SavePreset) => {
      setTargetDefaultField(undefined);
      setEditingPreset(preset);
      setEditorOpenState(true);
    },
    openEditorForDefaultField: (field: SavePresetDefaultField) => {
      if (editorOpenRef.current) return;
      setEditingPreset(undefined);
      setTargetDefaultField(field);
      setEditorOpenState(true);
    },
    setConfirmDelete,
    setEditingPreset,
    setIsEditorOpen: setEditorOpenState,
    targetDefaultField,
  };
}
