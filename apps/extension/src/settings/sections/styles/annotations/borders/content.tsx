import type { EffectMode } from '../../../../../features/highlighter/contracts';
import { translate } from '../../../../../platform/i18n';
import { SegmentedRow } from '../../../../../ui/compact-inspector-controls';
import { BorderPresetEditor } from '../../../../../ui/highlighter-preset-editor';
import {
  SettingsControlRow,
  SettingsGroup,
  settingsSectionClassName,
} from '../../../../section-surface';
import { SettingsPresetEditorDrawer } from '../preset-editor-drawer';
import { HighlighterPresetsPanel } from './presets-panel';
import type { HighlighterSectionContentProps } from './types';
import { useLinkedAnnotationTemplateOptions } from '../../../../../composition/frame-annotation-controls/frame/linked-template-options';

export function HighlighterSectionContent(props: HighlighterSectionContentProps) {
  const { presets } = props;
  const linkedTemplateOptions = useLinkedAnnotationTemplateOptions();
  const canResetEditingPreset =
    presets.editingPreset?.origin === 'system' && presets.editingPreset.customized === true;

  return (
    <section
      className={`${settingsSectionClassName} space-y-5`}
      data-ui="settings.annotations.borders"
    >
      <SettingsGroup
        title={translate('highlighter.section.newSession.sectionTitle')}
        description={translate('highlighter.section.newSession.sectionDescription')}
      >
        <SettingsControlRow label={translate('highlighter.section.newSession.effectModeLabel')}>
          <SegmentedRow<EffectMode>
            ariaLabel={translate('highlighter.section.newSession.effectModeLabel')}
            columns={3}
            onChange={(mode) => void presets.handleUpdateDefaultEffectMode(mode)}
            options={[
              { label: translate('content.interactiveFrame.effectBorder'), value: 'border' },
              { label: translate('content.interactiveFrame.effectBlur'), value: 'blur' },
              { label: translate('content.interactiveFrame.effectFocus'), value: 'focus' },
            ]}
            value={props.settings.defaultEffectMode}
          />
        </SettingsControlRow>
      </SettingsGroup>
      <HighlighterPresetsPanel presets={presets} settings={props.settings} />
      <BorderPresetEditor
        dialogContainer={SettingsPresetEditorDrawer}
        isOpen={presets.isEditorOpen}
        isSaving={presets.isSaving ?? false}
        onClose={presets.handleCloseEditor}
        {...(canResetEditingPreset && presets.editingPreset
          ? {
              onReset: async () => {
                await presets.handleResetPreset(presets.editingPreset!.id);
                presets.handleCloseEditor();
              },
            }
          : {})}
        onSave={presets.handleSavePreset}
        linkedTemplateOptions={linkedTemplateOptions}
        {...(presets.editingPreset === undefined ? {} : { preset: presets.editingPreset })}
      />
    </section>
  );
}
