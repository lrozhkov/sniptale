import {
  decodeInterfacePalette,
  INTERFACE_PALETTE_KEY,
  readPaletteImportIdentity,
} from '../interface-palette';
import { normalizePageLaunchPreferences } from '../../../contracts/page-launch';
import { projectQuickActionAppearanceForTransfer } from '../../../contracts/quick-action-appearance';
import { readVisualCatalogPreferences } from '../effect-bundles/preferences';
import type { PersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { listAnimationCatalogEntries } from '../effect-bundles';
import { listGlPresetCatalogEntries } from '../effect-bundles/gl-presets';
import {
  encodeEffectSettingsEntry,
  encodeGlPresetSettingsEntry,
} from '../effect-bundles/settings-transfer';
import type {
  SettingsTransferDomainPayload,
  SettingsTransferDynamicItem,
} from '../../../contracts/settings-transfer';
import {
  cloneSettingsTransferJsonValue,
  selectSettingsTransferModelMetadata,
} from '../../../contracts/settings-transfer';
import { parseContextMenuTree } from '../../../contracts/settings/context-menu-layout';
import { selectSettingsTransferProviderMetadata } from '../../../contracts/settings-transfer';
import { getGradientPresetDisplayName } from '../../../features/highlighter/gradient-presets/display-name';
import { getCalloutPresetDisplayName } from '../../../features/highlighter/callout-presets/display-name';
import { getBorderPresetDisplayName } from '../../../features/highlighter/presets/display-name';
import { getStepBadgePresetDisplayName } from '../../../features/highlighter/step-badge-presets/display-name';
import { getSurfaceStylePresetDisplayName } from '../../../features/highlighter/surface-style/display-name';
import { getEditorPresetDisplayName } from '../../../features/editor/presets/display';
import { getViewportPresetDisplayName } from '../../../features/viewport-presets/display-name';
import type { AppLocale } from '../../../platform/i18n';
import { DEFAULT_LOCALE, isAppLocale } from '@sniptale/runtime-contracts/i18n';
import { loadAISettings } from '../ai-settings';
import { loadAnnotationTemplateTagState } from '../annotation-template-tags';
import { loadCalloutPresetCatalog } from '../callout-presets';
import { serializeCalloutPresetCatalog } from '../callout-presets/migration';
import { loadVideoSettings } from '../capture-settings';
import { loadPopupStartupState } from '../capture-settings/popup-startup';
import { loadDrawingPaletteState } from '../drawing-palette';
import { loadEditorPresetState } from '../editor-presets';
import { loadGradientPresetCatalog } from '../gradient-presets';
import { loadHighlighterSettings } from '../highlighter';
import { browserStorage } from '../infrastructure/browser-storage';
import { getPromptTemplates, loadTemplateOrder } from '../prompt-templates';
import { getQuickActions } from '../quick-actions';
import { loadSettings } from '../settings';
import { loadStepBadgePresetCatalog } from '../step-badge-presets';
import { serializeStepBadgePresetCatalog } from '../step-badge-presets/migration';
import { loadSurfaceStylePresetCatalog } from '../surface-style-presets';
import { serializeSurfaceStylePresetCatalog } from '../surface-style-presets/parser';

import {
  AUDIO_PRESET_STORAGE_KEY,
  parseAudioPresetCatalog,
  projectAudioPresetTransfer,
} from '../audio-presets/catalog';

const THEME_STORAGE_KEY = 'sniptale-theme-preference';
const LOCALE_STORAGE_KEY = 'sniptale-locale-preference';

export interface SettingsTransferSnapshot {
  domains: Record<string, SettingsTransferDomainPayload>;
  dynamicItems: SettingsTransferDynamicItem[];
  dependencies: Record<string, string[]>;
  locale: AppLocale;
}

export async function readSettingsTransferSnapshot(
  permit?: PersistenceMutationPermit
): Promise<SettingsTransferSnapshot> {
  return (await collectSettingsSnapshot(permit)).snapshot;
}

/** Keep the local identity out of the public snapshot and every portable field. */
export async function readSettingsTransferImportSnapshot(permit?: PersistenceMutationPermit) {
  const initial = await readPaletteImportIdentity();
  if (!initial) return null;
  const { snapshot, palette } = await collectSettingsSnapshot(permit);
  const paletteIdentity = await readPaletteImportIdentity(palette);
  if (!paletteIdentity || paletteIdentity !== initial) return null;
  return {
    snapshot,
    paletteIdentity,
    isCurrent: async () => (await readPaletteImportIdentity()) === paletteIdentity,
  };
}

async function collectSettingsSnapshot(permit?: PersistenceMutationPermit) {
  const [
    settings,
    quickActions,
    video,
    popupStartup,
    highlighter,
    callouts,
    numbering,
    tags,
    editorPresets,
    palette,
    gradients,
    surfaces,
    ai,
    promptTemplates,
    templateOrder,
    preferences,
  ] = await Promise.all([
    loadSettings(),
    getQuickActions(),
    loadVideoSettings(),
    loadPopupStartupState(),
    loadHighlighterSettings(),
    loadCalloutPresetCatalog(),
    loadStepBadgePresetCatalog(),
    loadAnnotationTemplateTagState(),
    loadEditorPresetState(),
    loadDrawingPaletteState(),
    loadGradientPresetCatalog(),
    loadSurfaceStylePresetCatalog(),
    loadAISettings(),
    getPromptTemplates(),
    loadTemplateOrder(),
    browserStorage.local.get([
      THEME_STORAGE_KEY,
      LOCALE_STORAGE_KEY,
      AUDIO_PRESET_STORAGE_KEY,
      INTERFACE_PALETTE_KEY,
    ]),
  ]);

  const [effectCatalogs, glCatalogs, visualPreferences] = await Promise.all([
    listAnimationCatalogEntries(permit),
    listGlPresetCatalogEntries(permit),
    readVisualCatalogPreferences(permit),
  ]);
  const effects = await Promise.all(effectCatalogs.map(encodeEffectSettingsEntry));
  const audioPresets = parseAudioPresetCatalog(preferences[AUDIO_PRESET_STORAGE_KEY]);
  if (!audioPresets) throw new TypeError('Audio preset catalogue is unavailable.');
  const interfacePalette = decodeInterfacePalette(preferences[INTERFACE_PALETTE_KEY]);
  const storedLocale: unknown = preferences[LOCALE_STORAGE_KEY];
  const locale = isAppLocale(storedLocale) ? storedLocale : DEFAULT_LOCALE;
  const domains: Record<string, SettingsTransferDomainPayload> = {
    'styles.audio-effects': payload(projectAudioPresetTransfer(audioPresets)),
    'interface.preferences': payload({
      theme: preferences[THEME_STORAGE_KEY] ?? 'system',
      ...(interfacePalette.status === 'invalid' ? {} : { palettes: interfacePalette.palettes }),
      locale,
      popupStartup,
      contextMenu: settings.contextMenu,
      pageLaunch: normalizePageLaunchPreferences(settings.pageLaunch),
      interaction: settings.interaction,
    }),
    'capture.quick-actions': payload({
      items: quickActions.map((action) => ({
        ...action,
        ...(action.appearance
          ? { appearance: projectQuickActionAppearanceForTransfer(action.appearance) }
          : {}),
      })),
    }),
    'capture.viewport-presets': payload({
      items: settings.viewportPresets,
      defaultId: settings.defaultViewportPresetId,
    }),
    'capture.image': payload({
      format: settings.imageFormat,
      quality: settings.imageQuality,
      fullPageQuality: settings.fullPageQuality,
      fullPageImage: settings.fullPageImage,
      fullPageCapture: settings.fullPageCapture,
    }),
    'capture.pages': payload({
      resourceLimits: settings.exportResourceLimits,
      timing: settings.pagePackageCaptureTiming,
    }),
    'capture.video': payload({
      profiles: video.qualityProfiles,
      qualityProfileId: video.qualityProfileId,
      outputProfile: video.outputProfile,
    }),
    'capture.after-capture': payload({ action: settings.captureAction }),
    'capture.saving': payload({
      filenameRules: settings.filenameRules ?? { template: '' },
      templates: settings.presets ?? [],
      defaultImagePresetId: settings.defaultImagePresetId ?? null,
      defaultVideoPresetId: settings.defaultVideoPresetId ?? null,
      defaultExportPresetId: settings.defaultExportPresetId ?? null,
    }),
    'capture.retention': payload({ policy: settings.localStoragePolicy }),
    'styles.borders': payload(highlighter),
    'styles.callouts': payload(serializeCalloutPresetCatalog(callouts)),
    'styles.numbering': payload(serializeStepBadgePresetCatalog(numbering)),
    'styles.tags': payload(tags),
    'styles.tool-presets': payload(editorPresets),
    'styles.palettes': payload({
      slots: Object.fromEntries(palette.colors.map((color, index) => [`slot-${index}`, color])),
      ...(palette.names ? { names: palette.names } : {}),
    }),
    'styles.surfaces': payload(serializeSurfaceStylePresetCatalog(surfaces)),
    'styles.gradients': payload(gradients),
    'styles.video-effects': payload({
      items: effects,
      preferences: visualPreferences.filter((row) => row.kind === 'animation'),
      transitionItems: glCatalogs.map(encodeGlPresetSettingsEntry),
      transitionPreferences: visualPreferences.filter((row) => row.kind === 'transition'),
    }),
    ...collectAITransferDomains(ai, promptTemplates, templateOrder),
    'system.voice': payload({
      language: settings.voiceInput?.language ?? 'ru-RU',
      mode: settings.voiceInput?.mode ?? 'local-first',
    }),
  };

  const snapshot: SettingsTransferSnapshot = {
    domains,
    dynamicItems: collectSettingsTransferDynamicItems(domains, locale),
    dependencies: collectSettingsTransferDependencies(domains),
    locale,
  };
  return { snapshot, palette: interfacePalette };
}

function collectAITransferDomains(
  ai: Awaited<ReturnType<typeof loadAISettings>>,
  promptTemplates: Awaited<ReturnType<typeof getPromptTemplates>>,
  templateOrder: Awaited<ReturnType<typeof loadTemplateOrder>>
): Record<string, SettingsTransferDomainPayload> {
  const providers = ai.providers.map(selectSettingsTransferProviderMetadata);
  return {
    'ai.providers': payload({ items: providers }),
    'ai.models': payload({
      items: ai.models.map(selectSettingsTransferModelMetadata),
    }),
    'ai.chrome': payload({ enabled: ai.chromeAiEnabled }),
    'ai.prompts': payload({
      global: ai.globalSystemPrompt,
      scenario: ai.scenarioEditorSystemPrompt,
      recognition: ai.audioTranscriptionSystemPrompt ?? '',
      voiceCorrection: ai.voiceInputCorrectionSystemPrompt ?? '',
    }),
    'ai.prompt-templates': payload({ items: promptTemplates, order: templateOrder }),
  };
}

export function collectSettingsTransferDependencies(
  domains: Record<string, SettingsTransferDomainPayload>
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const video = asRecord(domains['capture.video']?.data);
  const videoProfiles = Array.isArray(video?.['profiles']) ? video['profiles'] : [];
  if (
    typeof video?.['qualityProfileId'] === 'string' &&
    videoProfiles.some((profile) => asRecord(profile)?.['id'] === video['qualityProfileId'])
  ) {
    result['capture.video.selection'] = [`capture.video.profiles.${video['qualityProfileId']}`];
  }
  const menuDependencies = collectContextMenuDependencies(domains);
  if (menuDependencies.length > 0) result['interface.preferences.context-menu'] = menuDependencies;
  const viewport = asRecord(domains['capture.viewport-presets']?.data);
  if (typeof viewport?.['defaultId'] === 'string') {
    result['capture.viewport-presets.default'] = [
      `capture.viewport-presets.items.${viewport['defaultId']}`,
    ];
  }
  const saving = asRecord(domains['capture.saving']?.data);
  const savingDependencies = [
    saving?.['defaultImagePresetId'],
    saving?.['defaultVideoPresetId'],
    saving?.['defaultExportPresetId'],
  ]
    .filter((id): id is string => typeof id === 'string')
    .map((id) => `capture.saving.templates.${id}`);
  if (savingDependencies.length > 0) result['capture.saving.defaults'] = savingDependencies;
  const tags = asRecord(domains['styles.tags']?.data);
  const tagDependencies = availableReferences(
    tags?.['activeFilterTagIds'],
    itemIds(tags?.['tags']),
    'styles.tags.items.'
  );
  if (tagDependencies.length > 0) result['styles.tags.active-filter'] = tagDependencies;
  for (const domainId of ['styles.surfaces', 'styles.gradients'] as const) {
    const style = asRecord(domains[domainId]?.data);
    const references = [
      ...Object.values(asRecord(style?.['defaultPresetIdBySurface']) ?? {}),
      ...Object.values(asRecord(style?.['favoriteIdsBySurface']) ?? {}).flatMap(
        (value): unknown[] => (Array.isArray(value) ? (value as unknown[]) : [])
      ),
    ];
    const dependencies = availableReferences(
      references,
      itemIds(style?.['presets']),
      `${domainId}.items.`
    );
    if (dependencies.length > 0) result[`${domainId}.defaults`] = dependencies;
  }
  const audio = asRecord(domains['styles.audio-effects']?.data);
  const audioPreferences = asRecord(audio?.['preferences']);
  const rawDisabledIds = audioPreferences?.['disabledIds'];
  const disabledAudioIds: unknown[] = Array.isArray(rawDisabledIds) ? rawDisabledIds : [];
  const audioDependencies = availableReferences(
    [audioPreferences?.['defaultId'], ...disabledAudioIds],
    itemIds(audio?.['presets']),
    'styles.audio-effects.items.'
  );
  if (audioDependencies.length) result['styles.audio-effects.preferences'] = audioDependencies;
  return result;
}

function availableReferences(value: unknown, availableIds: Set<string>, prefix: string): string[] {
  const references = Array.isArray(value) ? value : [];
  return [
    ...new Set(
      references
        .filter((id): id is string => typeof id === 'string' && availableIds.has(id))
        .map((id) => `${prefix}${id}`)
    ),
  ];
}

function collectContextMenuDependencies(
  domains: Record<string, SettingsTransferDomainPayload>
): string[] {
  const preferences = asRecord(domains['interface.preferences']?.data);
  const contextMenu = asRecord(preferences?.['contextMenu']);
  const layout = parseContextMenuTree(contextMenu?.['layout']);
  if (!layout) return [];
  const quickActions = itemIds(asRecord(domains['capture.quick-actions']?.data)?.['items']);
  const viewports = itemIds(asRecord(domains['capture.viewport-presets']?.data)?.['items']);
  const commands: string[] = [];
  const pending = [...layout.nodes];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'section') pending.push(...node.children);
    else commands.push(node.command);
  }
  const dependencies = new Set<string>();
  for (const command of commands) {
    const quickActionPrefix = 'sniptale.screenshots.quick-action.';
    const viewportPrefix = 'sniptale.window-resize.preset.';
    if (command.startsWith(quickActionPrefix)) {
      const id = command.slice(quickActionPrefix.length);
      if (quickActions.has(id)) dependencies.add(`capture.quick-actions.items.${id}`);
    } else if (command.startsWith(viewportPrefix)) {
      const id = decodeURIComponent(command.slice(viewportPrefix.length));
      if (viewports.has(id)) dependencies.add(`capture.viewport-presets.items.${id}`);
    }
  }
  return [...dependencies];
}

function itemIds(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(
    value.map((item) => asRecord(item)?.['id']).filter((id): id is string => typeof id === 'string')
  );
}

function payload(value: unknown): SettingsTransferDomainPayload {
  return { schemaVersion: 1, data: cloneSettingsTransferJsonValue(value) };
}

export function collectSettingsTransferDynamicItems(
  domains: Record<string, SettingsTransferDomainPayload>,
  locale?: AppLocale
): SettingsTransferDynamicItem[] {
  const result: SettingsTransferDynamicItem[] = [];
  addItems(result, domains, 'capture.quick-actions', 'items', locale, (item) =>
    typeof item['viewportPresetId'] === 'string'
      ? [`capture.viewport-presets.items.${item['viewportPresetId']}`]
      : []
  );
  addItems(result, domains, 'capture.viewport-presets', 'items', locale);
  addItems(result, domains, 'capture.video', 'profiles', locale);
  addItems(result, domains, 'capture.saving', 'templates', locale);
  addItems(result, domains, 'styles.borders', 'borderPresets', locale, annotationDependencies);
  addItems(result, domains, 'styles.callouts', 'presets', locale, annotationDependencies);
  addItems(result, domains, 'styles.numbering', 'presets', locale, annotationDependencies);
  addItems(result, domains, 'styles.tags', 'tags', locale);
  addEditorPresetItems(result, domains, locale);
  addPaletteItems(result, domains);
  addItems(result, domains, 'styles.surfaces', 'presets', locale);
  addItems(result, domains, 'styles.video-effects', 'items', locale);
  addItems(result, domains, 'styles.video-effects', 'transitionItems', locale);
  addItems(result, domains, 'styles.gradients', 'presets', locale);
  addItems(result, domains, 'styles.audio-effects', 'presets', locale);
  addItems(result, domains, 'ai.providers', 'items', locale);
  addItems(result, domains, 'ai.models', 'items', locale, (item) =>
    typeof item['providerId'] === 'string' ? [`ai.providers.items.${item['providerId']}`] : []
  );
  addItems(result, domains, 'ai.prompt-templates', 'items', locale);
  return result;
}

function addPaletteItems(
  target: SettingsTransferDynamicItem[],
  domains: Record<string, SettingsTransferDomainPayload>
): void {
  const data = asRecord(domains['styles.palettes']?.data);
  const slots = asRecord(data?.['slots']);
  for (const [id, color] of Object.entries(slots ?? {})) {
    if (typeof color !== 'string') continue;
    target.push({ collectionNodeId: 'styles.palettes.items', id, label: color });
  }
}

function addEditorPresetItems(
  target: SettingsTransferDynamicItem[],
  domains: Record<string, SettingsTransferDomainPayload>,
  locale?: AppLocale
): void {
  const data = asRecord(domains['styles.tool-presets']?.data);
  for (const family of ['step', 'sceneBackground'] as const) {
    const collection = asRecord(data?.[family]);
    const presets = Array.isArray(collection?.['presets']) ? collection['presets'] : [];
    for (const preset of presets) {
      const item = asRecord(preset);
      if (!item || typeof item['id'] !== 'string') continue;
      target.push({
        collectionNodeId: 'styles.tool-presets.items',
        id: `${family}:${item['id']}`,
        label:
          typeof item['name'] === 'string'
            ? getEditorPresetDisplayName(
                { name: item['name'], isSystemDefault: item['isSystemDefault'] === true },
                locale
              )
            : item['id'],
      });
    }
  }
}

function addItems(
  target: SettingsTransferDynamicItem[],
  domains: Record<string, SettingsTransferDomainPayload>,
  domainId: string,
  field: string,
  locale?: AppLocale,
  dependencies: (item: Record<string, unknown>) => string[] = () => []
): void {
  const data = asRecord(domains[domainId]?.data);
  const values = Array.isArray(data?.[field]) ? data[field] : [];
  for (const value of values) {
    const item = asRecord(value);
    if (!item || typeof item['id'] !== 'string') continue;
    target.push({
      collectionNodeId: resolveCollectionNodeId(domainId, field),
      id: item['id'],
      label: getItemDisplayName(item, domainId, locale),
      dependencies: dependencies(item),
    });
  }
}

function getItemDisplayName(
  item: Record<string, unknown>,
  domainId?: string,
  locale?: AppLocale
): string {
  const label = asRecord(item['label']);
  const localizedLabel = label?.[locale ?? 'en'];
  if (domainId === 'styles.video-effects' && typeof localizedLabel === 'string')
    return localizedLabel;
  const namedPreset = getNamedPresetIdentity(item);
  if (
    domainId === 'capture.viewport-presets' &&
    typeof item['kind'] === 'string' &&
    (typeof item['name'] === 'string' || typeof item['systemKey'] === 'string')
  ) {
    return getViewportPresetDisplayName(
      {
        kind: item['kind'],
        ...(typeof item['name'] === 'string' ? { name: item['name'] } : {}),
        ...(typeof item['nameOverride'] === 'string' ? { nameOverride: item['nameOverride'] } : {}),
        ...(typeof item['systemKey'] === 'string' ? { systemKey: item['systemKey'] } : {}),
      },
      locale
    );
  }
  if (namedPreset && domainId === 'styles.borders') {
    return getBorderPresetDisplayName(
      {
        ...namedPreset,
        customized: item['customized'] === true,
        ...(typeof item['systemPresetKey'] === 'string'
          ? { systemPresetKey: item['systemPresetKey'] }
          : {}),
      },
      locale
    );
  }
  if (namedPreset && domainId === 'styles.surfaces') {
    return getSurfaceStylePresetDisplayName(namedPreset, locale);
  }
  if (namedPreset && domainId === 'styles.gradients') {
    return getGradientPresetDisplayName(namedPreset, locale);
  }
  if (namedPreset && domainId === 'styles.callouts') {
    return getCalloutPresetDisplayName(getAnnotationPresetIdentity(item, namedPreset), locale);
  }
  if (namedPreset && domainId === 'styles.numbering') {
    return getStepBadgePresetDisplayName(getAnnotationPresetIdentity(item, namedPreset), locale);
  }
  for (const key of ['name', 'displayName', 'title', 'label', 'nameOverride'] as const) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return item['id'] as string;
}

function getAnnotationPresetIdentity(
  item: Record<string, unknown>,
  namedPreset: { id: string; name: string; origin: string }
) {
  return {
    ...namedPreset,
    customized: item['customized'] === true,
    ...(typeof item['systemPresetKey'] === 'string'
      ? { systemPresetKey: item['systemPresetKey'] }
      : {}),
  };
}

function getNamedPresetIdentity(item: Record<string, unknown>) {
  return typeof item['id'] === 'string' &&
    typeof item['name'] === 'string' &&
    typeof item['origin'] === 'string'
    ? { id: item['id'], name: item['name'], origin: item['origin'] }
    : null;
}

function resolveCollectionNodeId(domainId: string, field: string): string {
  if (field === 'presets' || field === 'borderPresets' || field === 'tags') {
    return `${domainId}.items`;
  }
  return `${domainId}.${field}`;
}

function annotationDependencies(item: Record<string, unknown>): string[] {
  const tagIds = Array.isArray(item['tagIds'])
    ? item['tagIds'].filter((id): id is string => typeof id === 'string')
    : [];
  const linkedTemplates = asRecord(item['linkedTemplates']);
  return [
    ...tagIds.map((id) => `styles.tags.items.${id}`),
    ...(typeof linkedTemplates?.['calloutPresetId'] === 'string'
      ? [`styles.callouts.items.${linkedTemplates['calloutPresetId']}`]
      : []),
    ...(typeof linkedTemplates?.['stepBadgePresetId'] === 'string'
      ? [`styles.numbering.items.${linkedTemplates['stepBadgePresetId']}`]
      : []),
  ];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
