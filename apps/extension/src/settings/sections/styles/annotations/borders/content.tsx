import { BorderPresetEditor } from '../../../../../ui/highlighter-preset-editor';
import { settingsSectionClassName } from '../../../../section-surface';
import { SettingsPresetEditorDrawer } from '../preset-editor-drawer';
import { HighlighterPresetsPanel } from './presets-panel';
import type { HighlighterSectionContentProps } from './types';
import { useLinkedAnnotationTemplateOptions } from '../../../../../composition/frame-annotation-controls/frame/linked-template-options';

export function HighlighterSectionContent(props: HighlighterSectionContentProps) {
  const { presets } = props;
  const linkedTemplateOptions = useLinkedAnnotationTemplateOptions();

  return (
    <section className={settingsSectionClassName} data-ui="settings.annotations.borders">
      <HighlighterPresetsPanel presets={presets} settings={props.settings} />
      <BorderPresetEditor
        dialogContainer={SettingsPresetEditorDrawer}
        isOpen={presets.isEditorOpen}
        isSaving={presets.isSaving ?? false}
        onClose={presets.handleCloseEditor}
        onSave={presets.handleSavePreset}
        linkedTemplateOptions={linkedTemplateOptions}
        {...(presets.editingPreset === undefined ? {} : { preset: presets.editingPreset })}
      />
    </section>
  );
}
