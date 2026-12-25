import { useState } from 'react';
import { ToggleField } from '../../../ui/compact-inspector-controls';
import { translate } from '../../../platform/i18n';
import { patchEditorWorkspaceDefaults } from '../../persistence/workspace';
import { useEditorStore } from '../../state/useEditorStore';

export function SelectionVisibilitySetting() {
  const enabled = useEditorStore((state) => state.workspace.hideSelectionWhileDragging);
  const updateWorkspace = useEditorStore((state) => state.updateWorkspace);
  const updateWorkspaceDefaults = useEditorStore((state) => state.updateWorkspaceDefaults);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  const handleChange = async (next: boolean) => {
    if (pending) return;
    setPending(true);
    setError(false);
    updateWorkspace({ hideSelectionWhileDragging: next });
    try {
      const defaults = await patchEditorWorkspaceDefaults({ hideSelectionWhileDragging: next });
      updateWorkspaceDefaults(defaults);
    } catch {
      updateWorkspace({ hideSelectionWhileDragging: enabled });
      setError(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      data-ui="editor.workspace.selection-visibility"
      aria-busy={pending}
      className="sniptale-parameter-stack"
      title={translate('editor.compact.hideSelectionWhileDraggingHint')}
    >
      <ToggleField
        presentation="segments"
        allowSwitchFallback={false}
        label={translate('editor.compact.hideSelectionWhileDragging')}
        value={enabled}
        disabled={pending}
        onChange={(next) => void handleChange(next)}
      />
      {error && (
        <p role="alert" className="px-2 text-xs text-[color:var(--sniptale-color-danger)]">
          {translate('editor.compact.selectionVisibilitySaveFailed')}
        </p>
      )}
    </div>
  );
}
