import {
  settingsCompactWorkbenchClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { SavePresetEditorModal } from '../editor-modal';
import type {
  SavePresetDefaultField,
  SavePresetsListProps,
  SavePresetsRowHandlers,
} from '../state/types';
import { DownloadPresetRows } from './cards';
import { PresetsList } from './list/root';

type SavePresetsSectionContentProps = {
  closeDeleteDialog: () => void;
  closeEditor: () => void;
  defaultExportPresetId: string | null;
  defaultImagePresetId: string | null;
  defaultVideoPresetId: string | null;
  handleDefaultExportChange: (value: string) => Promise<void>;
  handleDefaultImageChange: (value: string) => Promise<void>;
  handleDefaultVideoChange: (value: string) => Promise<void>;
  handleDeletePreset: SavePresetsRowHandlers['onDelete'];
  handleSavePreset: SavePresetsListProps['onSavePreset'];
  handleTogglePresetEnabled: SavePresetsRowHandlers['onToggleEnabled'];
  isLoading: boolean;
  openEditor: SavePresetsRowHandlers['onEdit'];
  openEditorForDefaultField?: (field: SavePresetDefaultField) => void;
  presetOptions: { value: string; label: string }[];
  view: 'templates' | 'files';
} & Pick<
  SavePresetsListProps,
  | 'confirmDelete'
  | 'confirmDeletePreset'
  | 'editingPreset'
  | 'isEditorOpen'
  | 'onMoveBefore'
  | 'presets'
>;

function buildPresetsListProps(props: SavePresetsSectionContentProps): SavePresetsListProps {
  return {
    defaultExportPresetId: props.defaultExportPresetId,
    defaultImagePresetId: props.defaultImagePresetId,
    defaultVideoPresetId: props.defaultVideoPresetId,
    isLoading: props.isLoading,
    confirmDelete: props.confirmDelete,
    confirmDeletePreset: props.confirmDeletePreset,
    isEditorOpen: props.isEditorOpen,
    onCloseDeleteDialog: props.closeDeleteDialog,
    onCloseEditor: props.closeEditor,
    onDelete: props.handleDeletePreset,
    onMoveBefore: props.onMoveBefore,
    onEdit: props.openEditor,
    onSavePreset: props.handleSavePreset,
    onToggleEnabled: props.handleTogglePresetEnabled,
    presets: props.presets,
    ...(props.editingPreset === undefined ? {} : { editingPreset: props.editingPreset }),
  };
}

export function SavePresetsSectionContent(props: SavePresetsSectionContentProps) {
  if (props.view === 'templates') {
    return (
      <div className={settingsSectionClassName}>
        <PresetsList {...buildPresetsListProps(props)} />
      </div>
    );
  }

  return (
    <div className={`${settingsSectionClassName} ${settingsCompactWorkbenchClassName}`}>
      <DownloadPresetRows
        defaultExportPresetId={props.defaultExportPresetId}
        defaultImagePresetId={props.defaultImagePresetId}
        defaultVideoPresetId={props.defaultVideoPresetId}
        isEditorOpen={props.isEditorOpen}
        isLoading={props.isLoading}
        {...(props.openEditorForDefaultField
          ? { onAddPresetForField: props.openEditorForDefaultField }
          : {})}
        onDefaultExportChange={props.handleDefaultExportChange}
        onDefaultImageChange={props.handleDefaultImageChange}
        onDefaultVideoChange={props.handleDefaultVideoChange}
        presetOptions={props.presetOptions}
      />
      {props.isEditorOpen ? (
        <SavePresetEditorModal
          onClose={props.closeEditor}
          onSave={props.handleSavePreset}
          {...(props.editingPreset === undefined ? {} : { preset: props.editingPreset })}
        />
      ) : null}
    </div>
  );
}
