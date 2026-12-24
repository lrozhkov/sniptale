import { useState } from 'react';
import { SettingsCollectionDeleteDialog } from '../../../../section-surface/collection';
import { translate, useAppLocale } from '../../../../../platform/i18n';
import { getStepBadgePresetDisplayName } from '../../../../../features/highlighter/step-badge-presets/display-name';
import { StepBadgePresetPreview } from '../../../../../ui/highlighter-preset-editor/step-badge/thumbnail';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import type { StepBadgePresetCatalogController } from './types';
import {
  AnnotationTemplateQueryControls,
  AnnotationTemplateQueryEmpty,
  AnnotationTemplateTagChips,
  queryAnnotationTemplateValues,
  resolveAnnotationTemplateTags,
  useAnnotationTemplateTagState,
} from '../../../../../ui/annotation-template-query';
import { DEFAULT_ANNOTATION_SESSION_DEFAULTS } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { AnnotationNewSessionDefaults } from '../new-session-defaults';
import { useDefaultAnnotationFramePreviewContext } from '../preview-frame-context';

type StepBadgePreset = NonNullable<StepBadgePresetCatalogController['catalog']>['presets'][number];

export function StepBadgePresetsPanel({
  controller,
}: {
  controller: StepBadgePresetCatalogController;
}) {
  const locale = useAppLocale();
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<{ preset: StepBadgePreset; name: string } | null>(null);
  const tagState = useAnnotationTemplateTagState();
  const isFiltered = query.trim().length > 0 || tagState.state.activeFilterTagIds.length > 0;
  const previewFrame = useDefaultAnnotationFramePreviewContext();
  const sourcePresets = controller.catalog?.presets ?? [];
  const presets = queryAnnotationTemplateValues({
    activeFilterTagIds: tagState.state.activeFilterTagIds,
    ...(controller.catalog?.defaultPresetId
      ? { activeTemplateId: controller.catalog.defaultPresetId }
      : {}),
    getDisplayName: (preset) => getStepBadgePresetDisplayName(preset, locale),
    getTagIds: (preset) => preset.tagIds,
    query,
    tags: tagState.state.tags,
    values: sourcePresets,
  });
  const enabledCount = sourcePresets.filter((preset) => preset.enabled !== false).length;
  const items: readonly SettingsCollectionItem[] = presets.map((preset) => {
    const tags = resolveAnnotationTemplateTags(preset.tagIds, tagState.state.tags);
    return {
      id: preset.id,
      title: getStepBadgePresetDisplayName(preset, locale),
      meta:
        preset.settings.style.sizeSource === 'frame-border'
          ? translate('content.stepBadge.sizeFromFrame')
          : `${preset.settings.style.diameter}${translate('highlighter.section.unitPxSuffix')}`,
      preview: (
        <StepBadgePresetPreview frame={previewFrame.stepBadgeFrame} settings={preset.settings} />
      ),
      ...(tags.length > 0 ? { supplement: <AnnotationTemplateTagChips tags={tags} /> } : {}),
      enabled: preset.enabled !== false,
      isDefault: controller.catalog?.defaultPresetId === preset.id,
      busy: controller.isSaving,
      isBuiltIn: preset.origin === 'system',
      capabilities: {
        edit: true,
        toggle: true,
        setDefault: controller.catalog?.defaultPresetId !== preset.id,
        reset: preset.origin === 'system' && preset.customized === true,
        delete: preset.origin !== 'system',
        reorder: !isFiltered,
      },
      disabledActions: {
        ...(preset.enabled !== false && enabledCount <= 1
          ? { toggle: translate('highlighter.stepBadgePresets.lastEnabled') }
          : {}),
        ...(preset.enabled === false
          ? { 'set-default': translate('highlighter.stepBadgePresets.makeDefault') }
          : {}),
      },
    };
  });
  const byId = new Map(sourcePresets.map((preset) => [preset.id, preset]));
  const isReady = !controller.isLoading && !controller.error && controller.catalog !== null;
  const onAction = (action: SettingsCollectionAction) => {
    const preset = byId.get(action.itemId);
    if (!preset) return;
    if (action.type === 'toggle') void controller.actions.toggle(preset.id);
    if (action.type === 'set-default') void controller.actions.setDefault(preset.id);
    if (action.type === 'edit') controller.actions.edit(preset);
    if (action.type === 'reset') void controller.actions.reset(preset.id);
    if (action.type === 'delete') {
      setDeleting({ preset, name: getStepBadgePresetDisplayName(preset, locale) });
    }
  };
  return (
    <>
      {isReady ? (
        <AnnotationNewSessionDefaults
          copy={{
            enabledDescription: translate(
              'highlighter.stepBadgePresets.newSession.enabledDescription'
            ),
            enabledLabel: translate('highlighter.stepBadgePresets.newSession.enabledLabel'),
            frameTemplate: translate('highlighter.stepBadgePresets.newSession.frameTemplate'),
            primaryTemplate: translate('highlighter.stepBadgePresets.newSession.primaryTemplate'),
            sourceDescription: translate(
              'highlighter.stepBadgePresets.newSession.sourceDescription'
            ),
            sourceLabel: translate('highlighter.stepBadgePresets.newSession.sourceLabel'),
            sectionDescription: translate(
              'highlighter.stepBadgePresets.newSession.sectionDescription'
            ),
            sectionTitle: translate('highlighter.stepBadgePresets.newSession.sectionTitle'),
          }}
          defaults={controller.catalog?.newSessionDefaults ?? DEFAULT_ANNOTATION_SESSION_DEFAULTS}
          disabled={controller.isSaving}
          pending={controller.isSaving}
          onEnabledChange={(enabled) => void controller.actions.setNewSessionEnabled(enabled)}
          onTemplateSourceChange={(source) =>
            void controller.actions.setNewSessionTemplateSource(source)
          }
        />
      ) : null}
      <SettingsCollection
        ariaLabel={translate('highlighter.stepBadgePresets.title')}
        toolbarControls={
          isReady ? (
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
          ) : undefined
        }
        items={items}
        state={controller.isLoading ? 'loading' : controller.error ? 'error' : 'ready'}
        errorState={translate('highlighter.stepBadgePresets.messages.loadError')}
        {...(isReady
          ? {
              addAction: {
                label: translate('highlighter.stepBadgePresets.add'),
                disabled: controller.isSaving,
                onInvoke: controller.actions.add,
              },
            }
          : {})}
        emptyState={
          sourcePresets.length > 0 ? (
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
          controller.actions.moveBefore(intent.itemId, intent.beforeItemId)
        }
      />
      <SettingsCollectionDeleteDialog
        name={deleting?.name}
        isLoading={controller.isSaving}
        onCancel={() => {
          if (!controller.isSaving) setDeleting(null);
        }}
        onConfirm={async () => {
          if (!deleting || controller.isSaving) return;
          await controller.actions.delete(deleting.preset);
          setDeleting(null);
        }}
      />
    </>
  );
}
