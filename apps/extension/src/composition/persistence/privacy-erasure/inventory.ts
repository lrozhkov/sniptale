import { INTERFACE_PALETTE_KEY, PALETTE_IMPORT_SESSION_KEY } from '../interface-palette';
import {
  ALPHA_RESET_JOURNAL_KEY,
  DATABASE_BACKUP_RECEIPT_KEY,
  DATABASE_RESET_JOURNAL_KEY,
  EXPECTED_STORES,
} from '../infrastructure/indexed-db/core.stores.ts';
import {
  AI_CHROME_ENABLED_KEY,
  AI_SCENARIO_SELECTIONS_KEY,
  AI_SETTINGS_RESET_NOTICE_KEY,
  AI_STORAGE_RESET_PHASE_KEY,
  AI_VOICE_INPUT_CORRECTION_PROMPT_KEY,
  AI_DEFAULT_MODEL_KEY,
  AI_LOCAL_SECRET_KEY_STORAGE_KEY,
  AI_MODELS_KEY,
  AI_PASSPHRASE_SESSION_KEY_STORAGE_KEY,
  AI_PROVIDER_SECRETS_KEY,
  AI_PROVIDERS_KEY,
  AI_SECRET_PROTECTION_KEY,
  AI_SECRET_PROTECTION_TRANSITION_KEY,
  AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY,
  AI_STORAGE_MIGRATION_PHASE_KEY,
  AI_STORAGE_VERSION_KEY,
  LEGACY_AI_MASTER_KEY_STORAGE_KEY,
} from '../ai-settings/constants';
import type {
  BrowserStorageErasurePlan,
  LocalExtensionDataErasureOptions,
} from '@sniptale/runtime-contracts/privacy-erasure/types';
import {
  ANNOTATION_TEXT_TEMPLATES_KEY,
  TOOL_TEMPLATE_KEY_PREFIX,
} from '../annotation-text-templates/storage';
import { INSPECTOR_DISCLOSURE_KEY_PREFIX } from '../inspector-disclosures/store';
import { QUICK_PREVIEW_PREFERENCES_STORAGE_KEY } from '../quick-preview-preferences';
import { POPUP_PAGE_PACKAGE_PREFERENCES_STORAGE_KEY } from '../popup-export-preferences';
import { PICKER_CATALOG_STORAGE_KEY, PICKER_COMPACT_STORAGE_KEY } from '../picker-preferences';

export const LOCAL_EXTENSION_PAGE_STORAGE_KEYS = [
  'sniptale-theme-preference',
  'sniptale-palette-paint-hint',
  'sniptale-locale-preference',
  'sniptale.popup.trace',
  'sniptale.popup.perf',
  'sniptale:trace:namespaces',
  'sniptale.gallery.filters',
  'sniptale.gallery.facet-disclosures',
  'sniptale.gallery.caption-conflict-dismissed',
  'sniptale.review.order.active',
  'sniptale.review.order.done',
  'sniptale.videoReview.clipPlacement',
  'sniptale.videoReview.speedSpacing',
  'sniptale.context-menu.pending-layout',
] as const;

export const LOCAL_EXTENSION_PAGE_STORAGE_PREFIXES = [
  'sniptale-editor-inspector-template-view:',
] as const;

const localPreferenceKeys = [
  INTERFACE_PALETTE_KEY,
  'sniptale_audio_presets',
  'sniptale_welcome_shown',
  'sniptale-theme-preference',
  'sniptale-locale-preference',
  'sniptale_ai_modal_spoiler_open',
  PICKER_COMPACT_STORAGE_KEY,
  PICKER_CATALOG_STORAGE_KEY,
  'sniptale_export_json_spoiler_open',
  'sniptale_export_md_spoiler_open',
  'sniptale_editor_file_menu_save_to_folder_open',
  POPUP_PAGE_PACKAGE_PREFERENCES_STORAGE_KEY,
  'sniptale_popup_startup',
  'sniptale_video_editor_preview_preferences',
  QUICK_PREVIEW_PREFERENCES_STORAGE_KEY,
  ANNOTATION_TEXT_TEMPLATES_KEY,
  'sniptale_scenario_editor_navigator_collapsed',
  'sniptale_video_settings',
  'sniptale_video_ui_state',
  'sniptale_screenshot_setup',
  'sniptale_editor_export_settings',
  'sniptale_editor_workspace_defaults',
  'sniptale_editor_presets',
  'sniptale_editor_technical_data_preference',
  'sniptale_drawing_palette',
  'sniptale_quick_actions',
  'sniptale_quick_actions_display_mode',
  'sniptale_gallery_saved_views',
] as const;

const syncPreferenceKeys = [
  'sniptale_settings',
  'sniptale_annotation_template_tags',
  'sniptale_highlighter_settings',
  'sniptale_callout_presets',
  'sniptale_step_badge_presets',
  'sniptale_gradient_presets',
  'sniptale_surface_style_presets',
  'sniptale_auto_blur_settings',
] as const;

const aiProviderConfigurationKeys = [
  AI_SCENARIO_SELECTIONS_KEY,
  AI_SETTINGS_RESET_NOTICE_KEY,
  AI_STORAGE_RESET_PHASE_KEY,
  AI_PROVIDERS_KEY,
  AI_MODELS_KEY,
  AI_DEFAULT_MODEL_KEY,
  AI_CHROME_ENABLED_KEY,
  AI_STORAGE_VERSION_KEY,
] as const;

const aiProviderSecretKeys = [
  AI_PROVIDER_SECRETS_KEY,
  AI_LOCAL_SECRET_KEY_STORAGE_KEY,
  AI_SECRET_PROTECTION_KEY,
  AI_SECRET_PROTECTION_TRANSITION_KEY,
  AI_STORAGE_MIGRATION_PHASE_KEY,
  LEGACY_AI_MASTER_KEY_STORAGE_KEY,
] as const;

const localSensitiveKeys = [
  'sniptale.nativeApp.trustedClient',
  'sniptale.nativeApp.renderGeneration',
  'sniptale.renderServer.renderGeneration',
  'sniptale_page_recovery',
  'sniptale_design_review_sessions',
  'sniptale_background_presets',
  ALPHA_RESET_JOURNAL_KEY,
  DATABASE_BACKUP_RECEIPT_KEY,
  DATABASE_RESET_JOURNAL_KEY,
  'llm_request_history',
  'sniptale_export_time_history',
  'sniptale_library_maintenance_log',
  'sniptale_runtime_diagnostic_log',
  'sniptale_ai_global_prompt',
  'sniptale_ai_scenario_editor_prompt',
  'sniptale_ai_audio_transcription_prompt',
  AI_VOICE_INPUT_CORRECTION_PROMPT_KEY,
  'sniptale_last_save_as_dir',
  'sniptale_prompt_templates',
  'sniptale_template_order',
  'sniptale_page_style_registry',
  'sniptale_editor_recent_colors',
  'sniptale_editor_floating_layers',
  'sniptale_editor_raster_parameters',
  'sniptale.editor.command-palette',
  'sniptale.gallery.command-palette',
  'sniptale.popup.command-palette',
  'sniptale.settings.command-palette',
  'sniptale.video-editor.command-palette',
] as const;

const sessionSensitiveKeys = [
  PALETTE_IMPORT_SESSION_KEY,
  'sniptale.nativeApp.autoConnectPaused',
  'sniptale_page_recovery_claims',
  'sniptale_design_review_bindings',
  'diagnostics-active-sessions',
  'interaction-diagnostics-active-sessions',
  'scenario-tab-sessions',
  'video-active-recording-lease',
  'video-camera-recorder-grant',
  'video-post-record-result',
  'video-project-export-capabilities',
  'sniptale_page_access_active_tabs',
  'sniptale_popup_export_tab_selection_session',
  'sniptale_popup_export_job',
  'sniptale_page_package_job',
  'sniptale_page_package_temporary_tabs',
  'sniptale_full_page_capture_lease',
  'sniptale_native_full_page_capture_lease',
  'sniptale_project_export_active_job',
  AI_PASSPHRASE_SESSION_KEY_STORAGE_KEY,
  AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY,
] as const;

const localSensitiveKeyPrefixes = ['sniptale_video_editor_track_panel_prefs:'] as const;
const sessionSensitiveKeyPrefixes = [
  'scenarioPresentationSession:',
  'sniptale.content.pin-to-tab:tab:',
  'sniptale.annotation-fork-drafts:tab:',
] as const;

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

function removePreservedKeys(keys: readonly string[], preserved: readonly string[]): string[] {
  const preservedSet = new Set(preserved);
  return keys.filter((key) => !preservedSet.has(key));
}

export function getIndexedDbStoresForLocalExtensionDataErasure(): readonly string[] {
  return EXPECTED_STORES;
}

export function buildBrowserStorageErasurePlan(
  options: LocalExtensionDataErasureOptions
): BrowserStorageErasurePlan {
  const preservedLocalKeys = [
    ...(options.preservePreferences ? localPreferenceKeys : []),
    ...(!options.includeAiProviderSecrets
      ? [...aiProviderConfigurationKeys, ...aiProviderSecretKeys]
      : []),
  ];
  const localKeys = uniqueStrings([
    ...localPreferenceKeys,
    ...localSensitiveKeys,
    ...aiProviderConfigurationKeys,
    ...aiProviderSecretKeys,
  ]);

  return {
    local: removePreservedKeys(localKeys, preservedLocalKeys),
    localPrefixes: [
      ...localSensitiveKeyPrefixes,
      ...(options.preservePreferences
        ? []
        : [TOOL_TEMPLATE_KEY_PREFIX, INSPECTOR_DISCLOSURE_KEY_PREFIX]),
    ],
    session: [...sessionSensitiveKeys],
    sessionPrefixes: [...sessionSensitiveKeyPrefixes],
    sync: options.preservePreferences ? [] : [...syncPreferenceKeys],
    syncPrefixes: options.preservePreferences ? [] : ['sniptale_context_menu_layout_'],
  };
}
