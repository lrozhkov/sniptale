import { useState } from 'react';
import { translate } from '../../../../platform/i18n';
import type { SettingsCollectionAction, SettingsCollectionItem } from '../../../section-surface';
import { SettingsCollectionDeleteDialog } from '../../../section-surface/collection';

type PresetFlags = {
  enabled: boolean;
  origin: 'user' | 'system';
  isDefault: boolean;
  customized: boolean;
};

export type DeletingPresetTarget = { id: string; name: string };

/** Resource-specific previews remain local; preset action admission has one owner. */
export function projectPresetCollectionFlags(
  preset: PresetFlags
): Pick<
  SettingsCollectionItem,
  'enabled' | 'isBuiltIn' | 'isDefault' | 'badges' | 'capabilities' | 'disabledActions'
> {
  return {
    enabled: preset.enabled,
    isBuiltIn: preset.origin === 'system',
    isDefault: preset.isDefault,
    ...(preset.customized
      ? {
          badges: [
            {
              id: 'customized',
              label: translate('settings.editor.customizedBadge'),
              tone: 'warning' as const,
            },
          ],
        }
      : {}),
    capabilities: {
      delete: preset.origin === 'user',
      edit: true,
      reorder: true,
      reset: preset.origin === 'system' && preset.customized,
      setDefault: !preset.isDefault,
      toggle: true,
    },
    disabledActions: {
      ...(preset.isDefault ? { toggle: translate('settings.editor.defaultCannotDisable') } : {}),
      ...(preset.isDefault && preset.origin === 'user'
        ? { delete: translate('settings.editor.defaultCannotDelete') }
        : {}),
      ...(!preset.enabled
        ? { 'set-default': translate('settings.editor.disabledCannotBeDefault') }
        : {}),
    },
  };
}

export function dispatchPresetCollectionAction<T extends { id: string }>(
  presets: readonly T[],
  action: SettingsCollectionAction,
  edit: (preset: T) => void,
  actions: {
    onToggleEnabled(id: string): unknown;
    onSetDefault(id: string): unknown;
    onResetPreset(id: string): unknown;
    onDelete(id: string): unknown;
  },
  onRequestDelete?: (preset: T) => void
): void {
  const preset = presets.find((item) => item.id === action.itemId);
  if (!preset) return;
  if (action.type === 'edit') edit(preset);
  if (action.type === 'toggle') void actions.onToggleEnabled(preset.id);
  if (action.type === 'set-default') void actions.onSetDefault(preset.id);
  if (action.type === 'reset') void actions.onResetPreset(preset.id);
  if (action.type === 'delete') {
    if (onRequestDelete) onRequestDelete(preset);
    else void actions.onDelete(preset.id);
  }
}

export function editorPresetDialogProps<T extends { id: string }, TValue, TResult>(
  editor: 'new' | T | null,
  setEditor: (next: 'new' | T | null) => void,
  onCreate: (name: string, value: TValue) => TResult,
  onEdit: (id: string, name: string, value: TValue) => TResult
) {
  return {
    open: editor !== null,
    preset: editor === 'new' ? null : editor,
    onClose: () => setEditor(null),
    onSave: (name: string, value: TValue): TResult =>
      editor === 'new' ? onCreate(name, value) : onEdit(editor!.id, name, value),
  };
}

export function PresetCollectionDeleteDialog(props: {
  target: DeletingPresetTarget | null;
  onClear: () => void;
  onDelete: (id: string) => unknown;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <SettingsCollectionDeleteDialog
      name={props.target?.name}
      isLoading={busy}
      onCancel={props.onClear}
      onConfirm={async () => {
        if (!props.target || busy) return;
        setBusy(true);
        try {
          const deleted = await props.onDelete(props.target.id);
          if (deleted !== false) props.onClear();
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
