import { expect, it } from 'vitest';

import { EXPECTED_STORES } from '../infrastructure/indexed-db/core.stores.ts';
import {
  ALPHA_RESET_JOURNAL_KEY,
  DATABASE_BACKUP_RECEIPT_KEY,
  DATABASE_RESET_JOURNAL_KEY,
} from '../infrastructure/indexed-db/admission';
import {
  AI_LOCAL_SECRET_KEY_STORAGE_KEY,
  AI_PASSPHRASE_SESSION_KEY_STORAGE_KEY,
  AI_PROVIDER_SECRETS_KEY,
  AI_PROVIDERS_KEY,
  AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY,
} from '../ai-settings/constants';
import {
  buildBrowserStorageErasurePlan,
  getIndexedDbStoresForLocalExtensionDataErasure,
  LOCAL_EXTENSION_PAGE_STORAGE_KEYS,
} from './inventory';
import { POPUP_PAGE_PACKAGE_PREFERENCES_STORAGE_KEY } from '../popup-export-preferences';

it('uses the canonical IndexedDB store inventory for local data erasure', () => {
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toEqual(EXPECTED_STORES);
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('voice_input_history');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('image_workspaces');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('video_workspace_history');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('video_workspaces');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('video_workspace_drafts');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('aggregate_presentations');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('recording_recovery_sessions');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('recording_recovery_blocks');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('sync_connection');
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).not.toContain('editor_sessions');
});

it.each([true, false])(
  'invalidates pending palette imports when preservePreferences is %s',
  (preservePreferences) => {
    const plan = buildBrowserStorageErasurePlan({
      preservePreferences,
      includeAiProviderSecrets: false,
    });
    expect(plan.local.includes('sniptale-interface-palettes')).toBe(!preservePreferences);
    expect(plan.session).toContain('sniptale-interface-palettes-import-session');
  }
);

it('preserves preferences and AI provider secrets for the default delete-data mode', () => {
  const plan = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: false,
    preservePreferences: true,
  });

  expect(plan.local).not.toContain('sniptale-theme-preference');
  expect(plan.local).not.toContain('sniptale_picker_compact');
  expect(plan.local).not.toContain('sniptale_picker_catalog');
  expect(plan.local).not.toContain('sniptale_ai_modal_spoiler_open');
  expect(plan.local).not.toContain('sniptale_editor_file_menu_save_to_folder_open');
  expect(plan.local).not.toContain(POPUP_PAGE_PACKAGE_PREFERENCES_STORAGE_KEY);
  expect(plan.local).not.toContain('sniptale_video_editor_preview_preferences');
  expect(plan.local).not.toContain('sniptale_video_settings');
  expect(plan.local).not.toContain('sniptale_screenshot_setup');
  expect(plan.local).not.toContain('sniptale_drawing_palette');
  expect(plan.local).not.toContain('sniptale_editor_technical_data_preference');
  expect(plan.local).not.toContain('sniptale_gallery_saved_views');
  expect(plan.local).not.toContain(AI_PROVIDERS_KEY);
  expect(plan.local).not.toContain(AI_PROVIDER_SECRETS_KEY);
  expect(plan.local).not.toContain(AI_LOCAL_SECRET_KEY_STORAGE_KEY);
  expect(plan.local).toContain('sniptale_background_presets');
  expect(plan.local).toContain('llm_request_history');
  expect(plan.local).toContain('sniptale_export_time_history');
  expect(plan.local).toContain('sniptale_library_maintenance_log');
  expect(plan.local).toContain('sniptale_runtime_diagnostic_log');
  expect(plan.local).toContain('sniptale_prompt_templates');
  expect(plan.local).toContain('sniptale_ai_audio_transcription_prompt');
  expect(plan.local).toContain('sniptale_ai_voice_input_correction_prompt');
  expect(plan.local).toContain('sniptale.gallery.command-palette');
  expect(plan.local).toContain('sniptale.settings.command-palette');
  expect(plan.local).toContain('sniptale.video-editor.command-palette');
  expect(plan.local).toContain(ALPHA_RESET_JOURNAL_KEY);
  expect(plan.local).toContain(DATABASE_BACKUP_RECEIPT_KEY);
  expect(plan.local).toContain(DATABASE_RESET_JOURNAL_KEY);
  expect(plan.localPrefixes).toContain('sniptale_video_editor_track_panel_prefs:');
  expect(plan.session).toContain('diagnostics-active-sessions');
  expect(plan.session).toContain('interaction-diagnostics-active-sessions');
  expect(plan.session).toContain('video-project-export-capabilities');
  expect(plan.session).toContain('sniptale_page_access_active_tabs');
  expect(plan.session).toContain('sniptale_popup_export_tab_selection_session');
  expect(plan.session).toContain('sniptale_popup_export_job');
  expect(plan.session).toContain('sniptale_page_package_job');
  expect(plan.session).toContain('sniptale_page_package_temporary_tabs');
  expect(plan.session).toContain('sniptale_native_full_page_capture_lease');
  expect(plan.session).toContain(AI_PASSPHRASE_SESSION_KEY_STORAGE_KEY);
  expect(plan.session).toContain(AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY);
  expect(plan.sessionPrefixes).toContain('scenarioPresentationSession:');
  expect(plan.sessionPrefixes).toContain('sniptale.content.pin-to-tab:tab:');
  expect(plan.sessionPrefixes).toContain('sniptale.annotation-fork-drafts:tab:');
  expect(plan.sync).toEqual([]);
  expect(plan.syncPrefixes).toEqual([]);
});

it('removes preferences and AI provider secrets for factory reset mode', () => {
  const plan = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: true,
    preservePreferences: false,
  });

  expect(plan.local).toContain('sniptale-theme-preference');
  expect(plan.local).toContain('sniptale_picker_compact');
  expect(plan.local).toContain('sniptale_picker_catalog');
  expect(plan.local).toContain('sniptale_ai_modal_spoiler_open');
  expect(plan.local).toContain('sniptale_export_json_spoiler_open');
  expect(plan.local).toContain('sniptale_export_md_spoiler_open');
  expect(plan.local).toContain('sniptale_editor_file_menu_save_to_folder_open');
  expect(plan.local).toContain(POPUP_PAGE_PACKAGE_PREFERENCES_STORAGE_KEY);
  expect(plan.local).toContain('sniptale_video_editor_preview_preferences');
  expect(plan.local).toContain('sniptale_scenario_editor_navigator_collapsed');
  expect(plan.local).toContain('sniptale_video_settings');
  expect(plan.local).toContain('sniptale_screenshot_setup');
  expect(plan.local).toContain('sniptale_drawing_palette');
  expect(plan.local).toContain('sniptale_editor_technical_data_preference');
  expect(plan.local).toContain('sniptale_gallery_saved_views');
  expect(plan.local).toContain('sniptale.editor.command-palette');
  expect(plan.local).toContain('sniptale.gallery.command-palette');
  expect(plan.local).toContain('sniptale.popup.command-palette');
  expect(plan.local).toContain('sniptale.settings.command-palette');
  expect(plan.local).toContain('sniptale.video-editor.command-palette');
  expect(plan.local).toContain(AI_PROVIDERS_KEY);
  expect(plan.local).toContain(AI_PROVIDER_SECRETS_KEY);
  expect(plan.local).toContain(AI_LOCAL_SECRET_KEY_STORAGE_KEY);
  expect(plan.localPrefixes).toContain('sniptale_video_editor_track_panel_prefs:');
  expect(plan.sync).toContain('sniptale_settings');
  expect(plan.sync).toContain('sniptale_annotation_template_tags');
  expect(plan.sync).toContain('sniptale_auto_blur_settings');
  expect(plan.sync).toContain('sniptale_callout_presets');
  expect(plan.sync).toContain('sniptale_gradient_presets');
  expect(plan.syncPrefixes).toContain('sniptale_context_menu_layout_');
});

it('includes extension-page trace localStorage in the page-local erasure inventory', () => {
  expect(LOCAL_EXTENSION_PAGE_STORAGE_KEYS).toContain('sniptale-palette-paint-hint');
  expect(LOCAL_EXTENSION_PAGE_STORAGE_KEYS).toContain('sniptale:trace:namespaces');
  expect(LOCAL_EXTENSION_PAGE_STORAGE_KEYS).toContain('sniptale.gallery.filters');
  expect(LOCAL_EXTENSION_PAGE_STORAGE_KEYS).toContain('sniptale.gallery.facet-disclosures');
  expect(LOCAL_EXTENSION_PAGE_STORAGE_KEYS).toContain(
    'sniptale.gallery.caption-conflict-dismissed'
  );
});

it('erases quick preview preferences only when preferences are not preserved', () => {
  const key = 'sniptale_quick_preview_preferences';
  const erased = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: true,
    preservePreferences: false,
  });
  const preserved = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: true,
    preservePreferences: true,
  });
  expect(erased.local).toContain(key);
  expect(erased.local).toContain('sniptale_video_editor_preview_preferences');
  expect(preserved.local).not.toContain(key);
  expect(preserved.local).not.toContain('sniptale_video_editor_preview_preferences');
  expect(erased.sync).not.toContain(key);
  expect(erased.session).not.toContain(key);
});

it('preserves the first-show marker with preferences and removes it during a full reset', () => {
  expect(
    buildBrowserStorageErasurePlan({ includeAiProviderSecrets: false, preservePreferences: true })
      .local
  ).not.toContain('sniptale_welcome_shown');
  expect(
    buildBrowserStorageErasurePlan({ includeAiProviderSecrets: false, preservePreferences: false })
      .local
  ).toContain('sniptale_welcome_shown');
});

it('erases page recovery records and identity claims while preferences are preserved', () => {
  const plan = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: false,
    preservePreferences: true,
  });
  expect(plan.local).toContain('sniptale_page_recovery');
  expect(plan.local).toContain('sniptale_design_review_sessions');
  expect(plan.session).toContain('sniptale_page_recovery_claims');
  expect(plan.session).toContain('sniptale_design_review_bindings');
  expect(plan.local).not.toContain('sniptale_drawing_palette');
});

it.each([true, false])(
  'always erases native connection authority when preservePreferences is %s',
  (preservePreferences) => {
    const plan = buildBrowserStorageErasurePlan({
      includeAiProviderSecrets: false,
      preservePreferences,
    });
    expect(plan.local).toContain('sniptale.nativeApp.trustedClient');
    expect(plan.local).toContain('sniptale.nativeApp.renderGeneration');
    expect(plan.local).toContain('sniptale.renderServer.renderGeneration');
    expect(plan.session).toContain('sniptale.nativeApp.autoConnectPaused');
    expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('sync_connection');
    if (preservePreferences) expect(plan.local).not.toContain('sniptale-theme-preference');
    else expect(plan.local).toContain('sniptale-theme-preference');
  }
);

it('includes the common journal and recovery key store in verified local-data erasure', () => {
  expect(getIndexedDbStoresForLocalExtensionDataErasure()).toContain('secret_protection');
});

it('preserves audio presets only when the user keeps preferences', () => {
  expect(
    buildBrowserStorageErasurePlan({ includeAiProviderSecrets: false, preservePreferences: true })
      .local
  ).not.toContain('sniptale_audio_presets');
  expect(
    buildBrowserStorageErasurePlan({ includeAiProviderSecrets: false, preservePreferences: false })
      .local
  ).toContain('sniptale_audio_presets');
});

it.each([true, false])(
  'treats complete and partial tool templates alike with preservePreferences=%s',
  (preservePreferences) => {
    const plan = buildBrowserStorageErasurePlan({
      includeAiProviderSecrets: true,
      preservePreferences,
    });
    for (const key of [
      'sniptale_audio_presets',
      'sniptale_gallery_annotation_text_templates',
      'sniptale_gallery_tool_templates:text',
      'sniptale_gallery_tool_templates:audio',
      'sniptale_gallery_tool_templates:shape',
      'sniptale_gallery_tool_templates:export',
    ]) {
      const erased = plan.local.includes(key) || plan.localPrefixes.some((p) => key.startsWith(p));
      expect(erased).toBe(!preservePreferences);
      expect(plan.sync).not.toContain(key);
      expect(plan.session).not.toContain(key);
    }
  }
);
