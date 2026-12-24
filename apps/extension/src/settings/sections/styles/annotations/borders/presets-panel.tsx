import { useState } from 'react';
import { SettingsCollectionDeleteDialog } from '../../../../section-surface/collection';
import { translate, useAppLocale } from '../../../../../platform/i18n';
import { getBorderPresetDisplayName } from '../../../../../features/highlighter/presets/display-name';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import type { BorderPreset } from '../../../../../features/highlighter/contracts';
import { getHighlighterPresetPreviewStyle } from './helpers';
import type { HighlighterPresetsProps } from './types';
import {
  AnnotationTemplateQueryControls,
  AnnotationTemplateQueryEmpty,
  AnnotationTemplateTagChips,
  queryAnnotationTemplateValues,
  resolveAnnotationTemplateTags,
  useAnnotationTemplateTagState,
} from '../../../../../ui/annotation-template-query';

export function HighlighterPresetsPanel({ presets, settings }: HighlighterPresetsProps) {
  const locale = useAppLocale();
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<{ preset: BorderPreset; name: string } | null>(null);
  const tagState = useAnnotationTemplateTagState();
  const isFiltered = query.trim().length > 0 || tagState.state.activeFilterTagIds.length > 0;
  const enabledCount = settings.borderPresets.filter((preset) => preset.enabled !== false).length;
  const filteredPresets = queryAnnotationTemplateValues({
    activeFilterTagIds: tagState.state.activeFilterTagIds,
    activeTemplateId: settings.defaultBorderPresetId,
    getDisplayName: (preset) => getBorderPresetDisplayName(preset, locale),
    getTagIds: (preset) => preset.tagIds,
    query,
    tags: tagState.state.tags,
    values: settings.borderPresets,
  });
  const items: readonly SettingsCollectionItem[] = filteredPresets.map((preset) => {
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
    const tags = resolveAnnotationTemplateTags(preset.tagIds, tagState.state.tags);
    return {
      id: preset.id,
      title: getBorderPresetDisplayName(preset, locale),
      meta: linkedMeta.length > 0 ? `${baseMeta} · ${linkedMeta.join(' · ')}` : baseMeta,
      preview: <span className="h-full w-full" style={getHighlighterPresetPreviewStyle(preset)} />,
      ...(tags.length > 0 ? { supplement: <AnnotationTemplateTagChips tags={tags} /> } : {}),
      enabled: preset.enabled !== false,
      isDefault: settings.defaultBorderPresetId === preset.id,
      isBuiltIn: preset.origin === 'system',
      ...(presets.isSaving === undefined ? {} : { busy: presets.isSaving }),
      capabilities: {
        edit: true,
        toggle: true,
        setDefault: settings.defaultBorderPresetId !== preset.id,
        reset: preset.origin === 'system' && preset.customized === true,
        delete: preset.origin !== 'system',
        reorder: !isFiltered,
      },
      disabledActions: {
        ...(preset.enabled !== false && enabledCount <= 1
          ? { toggle: translate('highlighter.section.lastEnabledPresetDisabled') }
          : {}),
        ...(preset.enabled === false
          ? { 'set-default': translate('highlighter.section.makeDefaultTitle') }
          : {}),
      },
    };
  });
  const byId = new Map(settings.borderPresets.map((preset) => [preset.id, preset]));
  const onAction = (action: SettingsCollectionAction) => {
    const preset = byId.get(action.itemId);
    if (!preset) return;
    if (action.type === 'toggle') void presets.handleTogglePresetEnabled(preset.id);
    if (action.type === 'set-default') void presets.handleSetDefaultPreset(preset.id);
    if (action.type === 'edit') presets.handleEditPreset(preset);
    if (action.type === 'reset') void presets.handleResetPreset(preset.id);
    if (action.type === 'delete') {
      setDeleting({ preset, name: getBorderPresetDisplayName(preset, locale) });
    }
  };
  return (
    <>
      <SettingsCollection
        ariaLabel={translate('highlighter.section.presetsLabel')}
        toolbarControls={
          <div className="w-full max-w-[320px]">
            <AnnotationTemplateQueryControls
              activeFilterTagIds={tagState.state.activeFilterTagIds}
              disabled={tagState.isLoading || tagState.error}
              onActiveFilterTagIdsChange={tagState.setActiveFilterTagIds}
              onQueryChange={setQuery}
              query={query}
              tags={tagState.state.tags}
            />
          </div>
        }
        items={items}
        addAction={{
          label: translate('highlighter.section.addButton'),
          ...(presets.isSaving === undefined ? {} : { disabled: presets.isSaving }),
          onInvoke: presets.handleAddPreset,
        }}
        emptyState={
          settings.borderPresets.length > 0 ? (
            <AnnotationTemplateQueryEmpty
              hasFilter={tagState.state.activeFilterTagIds.length > 0}
              onClearFilter={() => void tagState.setActiveFilterTagIds([])}
              onClearQuery={() => setQuery('')}
              query={query}
            />
          ) : (
            translate('highlighter.templateTags.noMatches')
          )
        }
        onAction={onAction}
        onMove={(intent: SettingsCollectionMoveIntent) =>
          presets.handleMoveBefore(intent.itemId, intent.beforeItemId)
        }
      />
      <SettingsCollectionDeleteDialog
        name={deleting?.name}
        isLoading={presets.isSaving ?? false}
        onCancel={() => {
          if (!presets.isSaving) setDeleting(null);
        }}
        onConfirm={async () => {
          if (!deleting || presets.isSaving) return;
          await presets.handleDeletePreset(deleting.preset);
          setDeleting(null);
        }}
      />
    </>
  );
}
