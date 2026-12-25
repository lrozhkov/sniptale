import { useState, type ComponentProps, type ReactNode } from 'react';
import { SettingsCollectionDeleteDialog } from '../../../section-surface/collection';
import { translate, useAppLocale, type AppLocale } from '../../../../platform/i18n';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../section-surface';
import {
  AnnotationTemplateQueryControls,
  AnnotationTemplateQueryEmpty,
  AnnotationTemplateTagChips,
  queryAnnotationTemplateValues,
  resolveAnnotationTemplateTags,
  useAnnotationTemplateTagState,
} from '../../../../ui/annotation-template-query';
import type {
  AnnotationSessionDefaults,
  AnnotationTemplateSource,
} from '@sniptale/runtime-contracts/highlighter/border-preset';
import { AnnotationNewSessionDefaults } from './new-session-defaults';

type AnnotationCatalogPresetBase = {
  id: string;
  origin?: 'system' | 'user' | undefined;
  enabled?: boolean | undefined;
  customized?: boolean | undefined;
  tagIds?: readonly string[] | undefined;
};

type NewSessionCopy = ComponentProps<typeof AnnotationNewSessionDefaults>['copy'];

function AnnotationPresetsEmptyState({
  hasPresets,
  hasFilter,
  query,
  onClearFilter,
  onClearQuery,
}: {
  hasPresets: boolean;
  hasFilter: boolean;
  query: string;
  onClearFilter: () => void;
  onClearQuery: () => void;
}) {
  if (!hasPresets) return translate('highlighter.templateTags.noMatches');
  return (
    <AnnotationTemplateQueryEmpty
      hasFilter={hasFilter}
      onClearFilter={onClearFilter}
      onClearQuery={onClearQuery}
      query={query}
    />
  );
}

/** Shared searchable, tag-filterable preset catalog panel for annotation style settings. */
export function AnnotationCatalogPresetsPanel<TPreset extends AnnotationCatalogPresetBase>({
  ariaLabel,
  addLabel,
  presets: sourcePresets,
  defaultPresetId,
  isReady = true,
  state,
  errorState,
  isSaving,
  lastEnabledLabel,
  makeDefaultLabel,
  getDisplayName,
  getMeta,
  renderPreview,
  actions,
  newSession,
}: {
  ariaLabel: string;
  addLabel: string;
  presets: readonly TPreset[];
  defaultPresetId?: string | undefined;
  isReady?: boolean;
  state?: 'loading' | 'error' | 'ready' | undefined;
  errorState?: string | undefined;
  isSaving?: boolean | undefined;
  lastEnabledLabel: string;
  makeDefaultLabel: string;
  getDisplayName: (preset: NoInfer<TPreset>, locale: AppLocale) => string;
  getMeta: (preset: NoInfer<TPreset>) => string;
  renderPreview: (preset: NoInfer<TPreset>) => ReactNode;
  actions: {
    add: () => void;
    delete: (preset: NoInfer<TPreset>) => Promise<void>;
    edit: (preset: NoInfer<TPreset>) => void;
    moveBefore: (id: string, beforeId: string | null) => Promise<void>;
    reset: (id: string) => Promise<void>;
    setDefault: (id: string) => Promise<void>;
    toggle: (id: string) => Promise<void>;
  };
  newSession?:
    | {
        copy: NewSessionCopy;
        defaults: AnnotationSessionDefaults;
        onEnabledChange: (enabled: boolean) => void;
        onTemplateSourceChange: (source: AnnotationTemplateSource) => void;
      }
    | undefined;
}) {
  const locale = useAppLocale();
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<{ preset: TPreset; name: string } | null>(null);
  const tagState = useAnnotationTemplateTagState();
  const isFiltered = query.trim().length > 0 || tagState.state.activeFilterTagIds.length > 0;
  const presets = queryAnnotationTemplateValues({
    activeFilterTagIds: tagState.state.activeFilterTagIds,
    ...(defaultPresetId ? { activeTemplateId: defaultPresetId } : {}),
    getDisplayName: (preset) => getDisplayName(preset, locale),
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
      title: getDisplayName(preset, locale),
      meta: getMeta(preset),
      preview: renderPreview(preset),
      ...(tags.length > 0 ? { supplement: <AnnotationTemplateTagChips tags={tags} /> } : {}),
      enabled: preset.enabled !== false,
      isDefault: defaultPresetId === preset.id,
      ...(isSaving === undefined ? {} : { busy: isSaving }),
      isBuiltIn: preset.origin === 'system',
      capabilities: {
        edit: true,
        toggle: true,
        setDefault: defaultPresetId !== preset.id,
        reset: preset.origin === 'system' && preset.customized === true,
        delete: preset.origin !== 'system',
        reorder: !isFiltered,
      },
      disabledActions: {
        ...(preset.enabled !== false && enabledCount <= 1 ? { toggle: lastEnabledLabel } : {}),
        ...(preset.enabled === false ? { 'set-default': makeDefaultLabel } : {}),
      },
    };
  });
  const byId = new Map(sourcePresets.map((preset) => [preset.id, preset]));
  const onAction = (action: SettingsCollectionAction) => {
    const preset = byId.get(action.itemId);
    if (!preset) return;
    if (action.type === 'toggle') void actions.toggle(preset.id);
    if (action.type === 'set-default') void actions.setDefault(preset.id);
    if (action.type === 'edit') actions.edit(preset);
    if (action.type === 'reset') void actions.reset(preset.id);
    if (action.type === 'delete') {
      setDeleting({ preset, name: getDisplayName(preset, locale) });
    }
  };
  return (
    <>
      {isReady && newSession ? (
        <AnnotationNewSessionDefaults
          copy={newSession.copy}
          defaults={newSession.defaults}
          disabled={isSaving ?? false}
          pending={isSaving ?? false}
          onEnabledChange={newSession.onEnabledChange}
          onTemplateSourceChange={newSession.onTemplateSourceChange}
        />
      ) : null}
      <SettingsCollection
        ariaLabel={ariaLabel}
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
        {...(state === undefined ? {} : { state })}
        {...(errorState === undefined ? {} : { errorState })}
        {...(isReady
          ? {
              addAction: {
                label: addLabel,
                ...(isSaving === undefined ? {} : { disabled: isSaving }),
                onInvoke: actions.add,
              },
            }
          : {})}
        emptyState={
          <AnnotationPresetsEmptyState
            hasPresets={sourcePresets.length > 0}
            hasFilter={tagState.state.activeFilterTagIds.length > 0}
            onClearFilter={() => void tagState.setActiveFilterTagIds([])}
            onClearQuery={() => setQuery('')}
            query={query}
          />
        }
        onAction={onAction}
        onMove={(intent: SettingsCollectionMoveIntent) =>
          actions.moveBefore(intent.itemId, intent.beforeItemId)
        }
      />
      <SettingsCollectionDeleteDialog
        name={deleting?.name}
        isLoading={isSaving ?? false}
        onCancel={() => {
          if (!isSaving) setDeleting(null);
        }}
        onConfirm={async () => {
          if (!deleting || isSaving) return;
          await actions.delete(deleting.preset);
          setDeleting(null);
        }}
      />
    </>
  );
}
