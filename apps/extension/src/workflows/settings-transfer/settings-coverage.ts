import type { SettingsSectionId } from '../../platform/navigation/extension-pages/settings-route/codec';

export const SETTINGS_TRANSFER_SECTION_COVERAGE = {
  // The package includes explicitly selected effect catalogs and their preferences.
  'video-effects': ['styles.video-effects', 'action/status'],
  // Step templates are scenario media aggregates covered by Media Hub backup.
  'scenario-layouts': ['action/status'],
  fonts: ['action/status'],
  'interface-browser': ['interface.preferences'],
  'quick-actions': ['capture.quick-actions', 'interface.preferences.page-launch'],
  'screen-sizes': ['capture.viewport-presets'],
  'media-quality': ['capture.image', 'capture.video', 'capture.pages'],
  saving: ['capture.after-capture', 'capture.saving', 'capture.retention'],
  annotations: ['styles.borders', 'styles.callouts', 'styles.numbering', 'styles.tags'],
  'editor-resources': [
    'styles.tool-presets',
    'styles.palettes',
    'styles.surfaces',
    'styles.gradients',
    'styles.audio-effects',
  ],
  'ai-connections': ['ai.providers', 'ai.models', 'ai.chrome'],
  'ai-prompts': ['ai.prompts', 'ai.prompt-templates'],
  'voice-input': [
    'system.voice',
    'system.voice.microphone',
    'system.voice.provider-bindings',
    'system.voice.history',
    'ai.prompts',
    'action/status',
  ],
  'native-app': ['action/status'],
  'access-data': ['action/status'],
  'events-logs': ['action/status'],
  'settings-transfer': ['action/status'],
} as const satisfies Record<SettingsSectionId, readonly string[]>;

export const SETTINGS_TRANSFER_VIEW_COVERAGE = {
  'editor-resources': {
    palettes: 'styles.palettes',
    surfaces: 'styles.surfaces',
    gradients: 'styles.gradients',
  },
  annotations: {
    borders: 'styles.borders',
    callouts: 'styles.callouts',
    numbering: 'styles.numbering',
    tags: 'styles.tags',
  },
} as const;

// Local background and vector catalogs retain their documented settings-transfer exclusions.
export const SETTINGS_TRANSFER_EXCLUDED_VIEW_COVERAGE = {
  'editor-resources': {
    backgrounds: {
      storageKey: 'sniptale_background_presets',
      policy: 'docs/security/data-handling.md',
      reason: 'Local-only background preset metadata is excluded from settings transfer.',
    },
    icons: {
      storeName: 'editor_vector_library',
      policy: 'docs/security/data-handling.md',
      reason:
        'Local vector catalog settings, metadata and cache are excluded from settings transfer.',
    },
  },
} as const;

export const SETTINGS_TRANSFER_EXCLUDED_CONTROL_COVERAGE = {
  'system.voice.provider-bindings': {
    policy: 'docs/security/data-handling.md',
    reason:
      'Settings transfer preserves the local recognition backend, model approvals, and correction switch.',
  },
  'system.voice.history': {
    policy: 'docs/security/data-handling.md',
    reason: 'Private microphone audio and transcripts are excluded from settings transfer.',
  },
} as const;

type SettingsTransferExcludedControlId = keyof typeof SETTINGS_TRANSFER_EXCLUDED_CONTROL_COVERAGE;

type PersistenceMutationCoverage = {
  sourceFile: string;
  mutations: readonly string[];
  transferIds?: readonly string[];
  excludedControlIds?: readonly SettingsTransferExcludedControlId[];
  classification?: 'secret' | 'action/status';
};

export const SETTINGS_TRANSFER_PERSISTENCE_MUTATION_COVERAGE = [
  excluded(
    'styles/editor-resources/icons/controller.ts',
    ['createEditorVectorCache', 'createEditorVectorLibraryMetadata'],
    'action/status'
  ),
  excluded('system/access-data/permissions/index.tsx', ['mutateVideoSettings'], 'action/status'),
  excluded(
    'system/events-logs/index.tsx',
    ['createEventHistory', 'createMaintenanceLog', 'createRuntimeLog'],
    'action/status'
  ),
  transferable(
    'capture/saving/filename-rules.tsx',
    ['updateSettings'],
    ['capture.saving.filenameRules']
  ),
  excluded(
    'styles/scenario-layouts/controller.ts',
    ['saveScenarioStepTemplate', 'deleteScenarioProjectRecord'],
    'action/status'
  ),
  excluded('styles/video-effects/controller.ts', ['deleteEffectBundle'], 'action/status'),
  excluded('styles/video-effects/gl-catalog.tsx', ['deleteGlPresetCatalogEntry'], 'action/status'),
  transferable(
    'styles/video-effects/gl-catalog.tsx',
    ['setBuiltinGlTransitionEnabled', 'setGlPresetCatalogEnabled'],
    ['styles.video-effects']
  ),
  transferable(
    'styles/video-effects/controller.ts',
    ['setEffectDocumentEnabled'],
    ['styles.video-effects']
  ),
  transferable('ai/connections/controller/chrome-ai.ts', ['saveChromeAiEnabled'], ['ai.chrome']),
  transferable(
    'ai/connections/controller/delete-actions.ts',
    ['deleteAIModel', 'deleteAIProvider'],
    ['ai.models', 'ai.providers']
  ),
  transferable('ai/connections/controller/model-order.ts', ['moveAIModel'], ['ai.models']),
  excluded(
    'ai/connections/controller/provider-secret-actions.ts',
    ['clearAIProviderSecret'],
    'secret'
  ),
  transferable(
    'ai/connections/controller/provider-card-actions.ts',
    ['setAIProviderEnabled'],
    ['ai.providers']
  ),
  excluded(
    'apps/extension/src/settings/secret-protection/context.tsx',
    ['createSecretProtectionClient', 'settingsRuntimeMessagingTransport'],
    'secret'
  ),
  transferable(
    'ai/connections/forms/save.ts',
    ['addAIModel', 'addAIProvider', 'updateAIModel', 'updateAIProvider'],
    ['ai.models', 'ai.providers']
  ),
  transferable(
    'ai/prompts/save.ts',
    [
      'resetAudioTranscriptionSystemPrompt',
      'resetGlobalSystemPrompt',
      'resetScenarioEditorSystemPrompt',
      'saveAudioTranscriptionSystemPrompt',
      'saveGlobalSystemPrompt',
      'saveScenarioEditorSystemPrompt',
    ],
    ['ai.prompts']
  ),
  transferable('capture/media-quality/image/controller.ts', ['updateSettings'], ['capture.image']),
  transferable(
    'capture/media-quality/video/use-profiles.ts',
    ['mutateVideoSettings'],
    ['capture.video']
  ),
  transferable(
    'capture/quick-actions/after-capture.tsx',
    ['updateSettings'],
    ['capture.after-capture']
  ),
  transferable(
    'capture/quick-actions/index.tsx',
    ['updateSettings'],
    ['interface.preferences.page-launch']
  ),
  transferable(
    'capture/quick-actions/crud/persistence.ts',
    ['saveQuickActions'],
    ['capture.quick-actions']
  ),
  transferable(
    'capture/saving/actions/sync.ts',
    ['updateSettings'],
    ['capture.after-capture', 'capture.saving']
  ),
  transferable('capture/screen-sizes/sync.ts', ['updateSettings'], ['capture.viewport-presets']),
  excluded(
    'capture/storage-drafts/index.tsx',
    ['requestLocalExtensionDataErasure'],
    'action/status'
  ),
  transferable(
    'capture/storage-drafts/use-storage-policy-state.ts',
    ['patchLocalStoragePolicy'],
    ['capture.retention']
  ),
  excluded(
    'capture/storage-drafts/use-storage-drafts-state.ts',
    ['cleanupDrafts'],
    'action/status'
  ),
  transferable(
    'general/interface-browser/controller.ts',
    ['changeInterfacePalette', 'updateSettings'],
    ['interface.preferences']
  ),
  transferable(
    'general/interface-browser/popup-startup-preference.ts',
    ['savePopupStartupSelection'],
    ['interface.preferences.popup-startup']
  ),
  transferable(
    'styles/annotations/borders/crud-actions.ts',
    [
      'addBorderPresetWithOutcome',
      'deleteBorderPreset',
      'resetSystemBorderPreset',
      'updateBorderPresetWithOutcome',
    ],
    ['styles.borders']
  ),
  transferable(
    'styles/annotations/borders/ordering-actions.ts',
    ['updateBorderPresetsOrder'],
    ['styles.borders']
  ),
  transferable(
    'styles/annotations/borders/persistence-actions.ts',
    [
      'saveDefaultBlurSettings',
      'saveDefaultEffectMode',
      'saveDefaultFocusSettings',
      'setBorderPresetEnabled',
      'setDefaultBorderPreset',
    ],
    ['styles.borders']
  ),
  transferable(
    'styles/annotations/callouts/controller.ts',
    [
      'createUserCalloutPreset',
      'deleteCalloutPreset',
      'resetSystemCalloutPreset',
      'setCalloutPresetEnabled',
      'setDefaultCalloutPreset',
      'updateCalloutPreset',
      'updateCalloutSessionDefaults',
      'updateCalloutPresetsOrder',
    ],
    ['styles.callouts']
  ),
  transferable(
    'styles/annotations/numbering/controller-actions.ts',
    [
      'createUserStepBadgePreset',
      'deleteStoredStepBadgePreset',
      'resetStoredSystemStepBadgePreset',
      'setDefaultStoredStepBadgePreset',
      'setStoredStepBadgePresetEnabled',
      'updateStoredStepBadgePreset',
      'updateStoredStepBadgePresetOrder',
    ],
    ['styles.numbering']
  ),
  transferable(
    'styles/annotations/numbering/controller.ts',
    ['updateStepBadgeSessionDefaults'],
    ['styles.numbering']
  ),
  transferable(
    'styles/annotations/tags/controller.ts',
    [
      'createAnnotationTemplateTag',
      'deleteAnnotationTemplateTag',
      'mergeAnnotationTemplateTag',
      'resetSystemAnnotationTemplateTag',
    ],
    ['styles.tags']
  ),
  transferable(
    'styles/editor-resources/palettes/actions.ts',
    ['saveEditorPaletteSettings'],
    ['styles.tool-presets']
  ),
  transferable(
    'styles/editor-resources/palettes/controller.ts',
    ['createDefaultDrawingPaletteState', 'changeDrawingPaletteColor', 'reorderDrawingPaletteColor'],
    ['styles.palettes']
  ),
  transferable(
    'styles/editor-resources/storage.ts',
    ['createDefaultEditorPresetStorageState'],
    ['styles.tool-presets']
  ),
  transferable(
    'styles/editor-resources/tools/actions.ts',
    [
      'deleteEditorPreset',
      'setDefaultEditorPreset',
      'setEditorPresetEnabled',
      'updateEditorPresetOrder',
    ],
    ['styles.tool-presets']
  ),
  excluded(
    'system/access-data/permissions/useSettingsPermissions/requests/request-actions/request-origin.ts',
    ['setLocalFileAccessOptIn'],
    'action/status'
  ),
  excluded(
    'system/access-data/permissions/useSettingsPermissions/requests/use-permission-revokes.ts',
    ['setLocalFileAccessOptIn'],
    'action/status'
  ),
  excluded(
    'system/access-data/privacy/index.tsx',
    ['requestLocalExtensionDataErasure'],
    'action/status'
  ),
  excluded(
    'system/native-app/controller.ts',
    ['createNativeAppRuntimeClient', 'settingsRuntimeMessagingTransport'],
    'action/status'
  ),
  excluded(
    'system/settings-transfer/client.ts',
    ['createSettingsTransferClient', 'settingsRuntimeMessagingTransport'],
    'action/status'
  ),
  transferable(
    'system/voice-input/use-voice-input.ts',
    ['updateSettings'],
    ['system.voice'],
    ['system.voice.provider-bindings']
  ),
  transferable(
    'system/voice-input/use-voice-model-selection.ts',
    ['saveVoiceInputCorrectionSystemPrompt', 'resetVoiceInputCorrectionSystemPrompt'],
    ['ai.prompts']
  ),
  // The factory supplies a read-only audio adapter here; this call does not publish history.
  excluded('system/voice-input/use-voice-history.ts', ['createVoiceInputHistory'], 'action/status'),
] as const satisfies readonly PersistenceMutationCoverage[];

function transferable(
  sourceFile: string,
  mutations: readonly string[],
  transferIds: readonly string[],
  excludedControlIds?: readonly SettingsTransferExcludedControlId[]
): PersistenceMutationCoverage {
  return {
    sourceFile,
    mutations,
    transferIds,
    ...(excludedControlIds ? { excludedControlIds } : {}),
  };
}

function excluded(
  sourceFile: string,
  mutations: readonly string[],
  classification: 'secret' | 'action/status'
): PersistenceMutationCoverage {
  return { sourceFile, mutations, classification };
}
