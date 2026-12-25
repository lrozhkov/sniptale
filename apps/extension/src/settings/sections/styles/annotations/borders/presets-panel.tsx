import { translate } from '../../../../../platform/i18n';
import { getBorderPresetDisplayName } from '../../../../../features/highlighter/presets/display-name';
import type { BorderPreset } from '../../../../../features/highlighter/contracts';
import { AnnotationCatalogPresetsPanel } from '../catalog-presets-panel';
import { getHighlighterPresetPreviewStyle } from './helpers';
import type { HighlighterPresetsProps } from './types';

function formatBorderPresetMeta(preset: BorderPreset): string {
  const styleLabel = translate(
    preset.style === 'solid'
      ? 'highlighter.editor.styleSolid'
      : preset.style === 'dashed'
        ? 'highlighter.editor.styleDashed'
        : 'highlighter.editor.styleDotted'
  );
  const linkedTemplates = preset.effects?.linkedTemplates;
  const linkedMeta = [
    ...(linkedTemplates?.calloutPresetId
      ? [translate('highlighter.editor.linkedCalloutTemplateLabel')]
      : []),
    ...(linkedTemplates?.stepBadgePresetId
      ? [translate('highlighter.editor.linkedStepBadgeTemplateLabel')]
      : []),
  ];
  const baseMeta = [
    `${preset.width}${translate('highlighter.section.unitPxSuffix')}, ${styleLabel}, `,
    `${preset.radius}${translate('highlighter.section.unitPxSuffix')} `,
    translate('highlighter.section.radiusSuffix'),
  ].join('');
  return linkedMeta.length > 0 ? `${baseMeta} · ${linkedMeta.join(' · ')}` : baseMeta;
}

export function HighlighterPresetsPanel({ presets, settings }: HighlighterPresetsProps) {
  return (
    <AnnotationCatalogPresetsPanel
      ariaLabel={translate('highlighter.section.presetsLabel')}
      addLabel={translate('highlighter.section.addButton')}
      presets={settings.borderPresets}
      defaultPresetId={settings.defaultBorderPresetId}
      isSaving={presets.isSaving}
      lastEnabledLabel={translate('highlighter.section.lastEnabledPresetDisabled')}
      makeDefaultLabel={translate('highlighter.section.makeDefaultTitle')}
      getDisplayName={getBorderPresetDisplayName}
      getMeta={formatBorderPresetMeta}
      renderPreview={(preset) => (
        <span className="h-full w-full" style={getHighlighterPresetPreviewStyle(preset)} />
      )}
      actions={{
        add: presets.handleAddPreset,
        delete: presets.handleDeletePreset,
        edit: presets.handleEditPreset,
        moveBefore: presets.handleMoveBefore,
        reset: presets.handleResetPreset,
        setDefault: presets.handleSetDefaultPreset,
        toggle: presets.handleTogglePresetEnabled,
      }}
    />
  );
}
