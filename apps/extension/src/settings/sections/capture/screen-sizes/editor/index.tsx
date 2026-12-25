import { useEffect, useState } from 'react';
import type { ViewportPreset } from '../../../../../contracts/settings';
import type { ViewportPresetDraft } from '../helpers';
import { resolveViewportPresetEditorTitle } from './helpers';
import { useViewportPresetEditorState } from './state';
import { ViewportPresetEditorContent, ViewportPresetEditorFooter } from './views';
import { SettingsEditorDialog } from '../../../../section-surface';

interface ViewportPresetEditorProps {
  isLoading?: boolean;
  isOpen: boolean;
  onClose: () => void;
  onSave: (draft: ViewportPresetDraft) => Promise<void>;
  preset?: ViewportPreset;
}

function createViewportPresetEditorStateArgs(args: ViewportPresetEditorProps) {
  return args.preset === undefined
    ? {
        isLoading: args.isLoading ?? false,
        isOpen: args.isOpen,
        onClose: args.onClose,
        onSave: args.onSave,
      }
    : {
        isLoading: args.isLoading ?? false,
        isOpen: args.isOpen,
        onClose: args.onClose,
        onSave: args.onSave,
        preset: args.preset,
      };
}

function createViewportPresetEditorFooterProps(args: {
  isSaving: boolean;
  isDisabled: boolean;
  label: string;
  onClose: () => void;
  preset?: ViewportPreset;
}) {
  return {
    disabled: args.isDisabled,
    isSaving: args.isSaving,
    label: args.label,
    onClose: args.onClose,
    ...(args.preset === undefined ? {} : { preset: args.preset }),
  };
}

function renderViewportPresetEditorBody(args: {
  isOpen: boolean;
  onClose: () => void;
  preset?: ViewportPreset;
  saveFailed: boolean;
  state: ReturnType<typeof useViewportPresetEditorState>;
}) {
  return (
    <SettingsEditorDialog
      isOpen={args.isOpen}
      width="420px"
      footerPlacement="content"
      onClose={args.onClose}
      closeDisabled={args.state.status.isDisabled}
      hasUnsavedChanges={args.state.status.hasUnsavedChanges}
      title={resolveViewportPresetEditorTitle(args.preset)}
    >
      {({ requestClose }) => (
        <form onSubmit={args.state.handlers.handleSubmit} className="contents">
          <ViewportPresetEditorContent
            height={args.state.form.height}
            isDisabled={args.state.status.isDisabled}
            isSystemPreset={args.preset?.kind === 'system'}
            label={args.state.form.label}
            saveFailed={args.saveFailed}
            setHeight={args.state.form.setHeight}
            setLabel={args.state.form.setLabel}
            setWidth={args.state.form.setWidth}
            width={args.state.form.width}
          />
          <ViewportPresetEditorFooter
            {...createViewportPresetEditorFooterProps({
              isDisabled: args.state.status.isDisabled,
              isSaving: args.state.status.isSaving,
              label: args.state.form.label,
              onClose: requestClose,
              ...(args.preset === undefined ? {} : { preset: args.preset }),
            })}
          />
        </form>
      )}
    </SettingsEditorDialog>
  );
}

export function ViewportPresetEditor({
  isOpen,
  onClose,
  onSave,
  preset,
  isLoading = false,
}: ViewportPresetEditorProps) {
  const [saveFailed, setSaveFailed] = useState(false);

  const handleSave = async (draft: ViewportPresetDraft) => {
    setSaveFailed(false);
    try {
      await onSave(draft);
    } catch (error) {
      setSaveFailed(true);
      throw error;
    }
  };

  const state = useViewportPresetEditorState(
    createViewportPresetEditorStateArgs(
      preset === undefined
        ? { isLoading, isOpen, onClose, onSave: handleSave }
        : { isLoading, isOpen, onClose, onSave: handleSave, preset }
    )
  );

  useEffect(() => {
    setSaveFailed(false);
  }, [isOpen, preset, state.form.label, state.form.width, state.form.height]);

  return renderViewportPresetEditorBody(
    preset === undefined
      ? { isOpen, onClose, saveFailed, state }
      : { isOpen, onClose, preset, saveFailed, state }
  );
}
