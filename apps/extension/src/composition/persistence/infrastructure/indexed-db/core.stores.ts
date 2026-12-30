import {
  SYNC_CAPTURE_SCOPE_PHASE_INDEX,
  SYNC_PENDING_SCOPE_DUE_INDEX,
  SYNC_QUEUE_SCOPE_STATUS_INDEX,
} from './sync-queue-index-migration';
import { DRAFT_EXPIRY_INDEX, ROW_REFERENCE_INDEX } from './row-index-contract';

// This is the first stable beta persistence generation. Alpha databases use a different name and
// are intentionally excluded from the supported migration graph.
export const DB_NAME = 'sniptale-db';
export const DB_VERSION = 103;
export const LEGACY_ALPHA_DB_NAMES = ['sniptale-video-db'] as const;
export const ALPHA_RESET_JOURNAL_KEY = 'sniptale.persistence.alpha-reset.v1';
export const DATABASE_RESET_JOURNAL_KEY = 'sniptale.persistence.database-reset.v1';
export const DATABASE_BACKUP_RECEIPT_KEY = 'sniptale.persistence.backup-receipt.v1';

export const VOICE_INPUT_HISTORY_STORE = 'voice_input_history';
export const STORE_NAME = 'recordings';
export const RECORDING_RECOVERY_SESSIONS_STORE = 'recording_recovery_sessions';
export const RECORDING_RECOVERY_BLOCKS_STORE = 'recording_recovery_blocks';
export const RECORDING_TELEMETRY_STORE = 'recording_telemetry';
export const RECORDING_CURSOR_TRAJECTORIES_STORE = 'recording_cursor_trajectories';
export const RECORDING_CURSOR_BLOCKS_STORE = 'recording_cursor_blocks';
export const RECORDING_EVENTS_STORE = 'recording_events';
export const DIAGNOSTICS_META_STORE = 'diagnostics_meta';
export const DIAGNOSTICS_EVENTS_STORE = 'diagnostics_events';
export const VIDEO_PROJECTS_STORE = 'video_projects';
export const VIDEO_PROJECT_REVISIONS_STORE = 'video_project_revisions';
export const SCENARIO_PROJECT_REVISIONS_STORE = 'scenario_project_revisions';
export const SCENARIO_PROJECTS_STORE = 'scenario_projects';
export const SCENARIO_PROJECT_HISTORY_STORE = 'scenario_project_history';
export const SCENARIO_PROJECT_UNITS_STORE = 'scenario_project_units';
export const PROJECT_ASSETS_STORE = 'project_assets';
export const SCENARIO_ASSETS_STORE = 'scenario_assets';
export const SCENARIO_PENDING_ASSETS_STORE = 'scenario_pending_assets';
export const PROJECT_EXPORTS_STORE = 'project_exports';
export const SCENARIO_EXPORTS_STORE = 'scenario_exports';
export const SCENARIO_STEP_EDITOR_DOCUMENTS_STORE = 'scenario_step_editor_documents';
export const MEDIA_LIBRARY_STORE = 'media_library';
export const MEDIA_RECORDING_SOURCE_INDEX = 'recordingSource';
export const MEDIA_PROJECT_ASSET_SOURCE_INDEX = 'projectAssetSource';
export const MEDIA_SOURCE_INDEX_KEY_PATHS = {
  [MEDIA_RECORDING_SOURCE_INDEX]: ['source.kind', 'source.recordingId'],
  [MEDIA_PROJECT_ASSET_SOURCE_INDEX]: ['source.kind', 'source.projectAssetId'],
} as const;
export const THUMBNAILS_STORE = 'thumbnails';
export const IMAGE_WORKSPACES_STORE = 'image_workspaces';
export const IMAGE_WORKSPACE_IDENTITIES_STORE = 'image_workspace_identities';
export const IMAGE_WORKSPACE_SUMMARIES_STORE = 'image_workspace_summaries';
export const VIDEO_WORKSPACES_STORE = 'video_workspaces';
export const VIDEO_REVIEW_IDENTITIES_STORE = 'video_review_identities';
export const VIDEO_WORKSPACE_HISTORY_STORE = 'video_workspace_history';
export const VIDEO_WORKSPACE_DRAFTS_STORE = 'video_workspace_drafts';
export const AGGREGATE_PRESENTATIONS_STORE = 'aggregate_presentations';
export const WEB_SNAPSHOTS_STORE = 'web_snapshots';
export const VIDEO_EFFECT_BUNDLES_STORE = 'video_effect_bundles';
export const VIDEO_ANIMATION_PACKAGES_STORE = 'video_animation_packages';
export const VIDEO_VISUAL_PREFERENCES_STORE = 'video_visual_preferences';
export const VIDEO_GL_TRANSITION_PRESETS_STORE = 'video_gl_transition_presets';
export const PROJECT_EXPORT_INPUTS_STORE = 'project_export_inputs';
export const FRAME_ANNOTATION_RASTER_JOBS_STORE = 'frame_annotation_raster_jobs';
export const EDITOR_VECTOR_LIBRARY_STORE = 'editor_vector_library';
export const FONT_LIBRARY_STORE = 'font_library';
export const LIBRARY_FOLDERS_STORE = 'library_folders';
export const LIBRARY_PLACEMENTS_STORE = 'library_placements';
export const LIBRARY_FOLDER_STATE_STORE = 'library_folder_state';
export const EDITOR_CUSTOM_SHAPES_STORE = 'editor_custom_shapes';
export const STATE_MANAGER_STORE = 'state_manager';
export const NATIVE_TRANSFER_SESSIONS_STORE = 'native_transfer_sessions';
export const NATIVE_TRANSFER_CHUNKS_STORE = 'native_transfer_chunks';
export const ASSET_RESIDENCY_STORE = 'asset_residency';
export const ASSET_REFS_STORE = 'asset_refs';
export const ASSET_OWNERS_STORE = 'asset_owners';
export const ASSET_OPERATIONS_STORE = 'asset_operations';
export const SYNC_CAPTURE_STORE = 'sync_capture';
export const SYNC_OUTBOX_STORE = 'sync_outbox';
export const SYNC_CATALOG_CACHE_STORE = 'sync_catalog_cache';
export const SYNC_CONNECTION_STORE = 'sync_connection';
export const SECRET_PROTECTION_STORE = 'secret_protection';
export const SCHEMA_CONTRACTS_STORE = 'schema_contracts';

export const EXPECTED_STORES = [
  STORE_NAME,
  RECORDING_TELEMETRY_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  RECORDING_RECOVERY_BLOCKS_STORE,
  DIAGNOSTICS_META_STORE,
  DIAGNOSTICS_EVENTS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_PROJECT_REVISIONS_STORE,
  SCENARIO_PROJECT_REVISIONS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PENDING_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  MEDIA_LIBRARY_STORE,
  THUMBNAILS_STORE,
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  WEB_SNAPSHOTS_STORE,
  VIDEO_EFFECT_BUNDLES_STORE,
  VIDEO_ANIMATION_PACKAGES_STORE,
  VIDEO_VISUAL_PREFERENCES_STORE,
  VIDEO_GL_TRANSITION_PRESETS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  FRAME_ANNOTATION_RASTER_JOBS_STORE,
  EDITOR_CUSTOM_SHAPES_STORE,
  EDITOR_VECTOR_LIBRARY_STORE,
  FONT_LIBRARY_STORE,
  LIBRARY_FOLDERS_STORE,
  LIBRARY_PLACEMENTS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
  STATE_MANAGER_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  NATIVE_TRANSFER_CHUNKS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_OPERATIONS_STORE,
  VOICE_INPUT_HISTORY_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CONNECTION_STORE,
  ASSET_RESIDENCY_STORE,
  SECRET_PROTECTION_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  SCHEMA_CONTRACTS_STORE,
] as const;

export const REVIEW_WORKSPACE_FORMAT_INDEX = 'formatVersion';
export const TRASHED_AT_INDEX = 'trashedAt';
export const TRASHED_AT_INDEX_KEY_PATHS = {
  [MEDIA_LIBRARY_STORE]: 'lifecycle.trashedAt',
  [VIDEO_PROJECTS_STORE]: 'lifecycle.trashedAt',
  [IMAGE_WORKSPACES_STORE]: 'lifecycle.trashedAt',
  [VIDEO_WORKSPACES_STORE]: 'project.lifecycle.trashedAt',
} as const;
export const TRASHED_AT_STORES = [
  MEDIA_LIBRARY_STORE,
  VIDEO_PROJECTS_STORE,
  IMAGE_WORKSPACES_STORE,
  VIDEO_WORKSPACES_STORE,
] as const;
export const RETENTION_CLASS_INDEX = 'retentionStorageClass';
export const RETENTION_CLASS_KEY_PATH = ['lifecycle.storageClass', 'id'];
export const RETENTION_CLASS_STORES = [
  VIDEO_PROJECTS_STORE,
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
] as const;

export const EXPECTED_INDEXES = {
  [STORE_NAME]: ['createdAt', ROW_REFERENCE_INDEX, RETENTION_CLASS_INDEX],
  [RECORDING_TELEMETRY_STORE]: ['updatedAt'],
  [RECORDING_RECOVERY_SESSIONS_STORE]: ['createdAt', 'recoveryId'],
  [RECORDING_RECOVERY_BLOCKS_STORE]: ['id'],
  [DIAGNOSTICS_META_STORE]: [],
  [DIAGNOSTICS_EVENTS_STORE]: ['recordingId'],
  [VIDEO_PROJECTS_STORE]: [
    'updatedAt',
    'usageReferenceKeys',
    ROW_REFERENCE_INDEX,
    RETENTION_CLASS_INDEX,
    TRASHED_AT_INDEX,
  ],
  [VIDEO_PROJECT_REVISIONS_STORE]: [],
  [SCENARIO_PROJECT_REVISIONS_STORE]: [],
  [SCENARIO_PROJECTS_STORE]: ['updatedAt', RETENTION_CLASS_INDEX],
  [SCENARIO_PROJECT_HISTORY_STORE]: ['projectId'],
  [SCENARIO_PROJECT_UNITS_STORE]: ['projectId'],
  [PROJECT_ASSETS_STORE]: ['createdAt', 'originMediaId', ROW_REFERENCE_INDEX],
  [SCENARIO_ASSETS_STORE]: [
    'projectId',
    'createdAt',
    'borrowedMediaId',
    'galleryAssetId',
    ROW_REFERENCE_INDEX,
  ],
  [SCENARIO_PENDING_ASSETS_STORE]: ['tabId', 'createdAt'],
  [PROJECT_EXPORTS_STORE]: ['projectId', 'createdAt', ROW_REFERENCE_INDEX],
  [SCENARIO_EXPORTS_STORE]: ['projectId', 'createdAt', ROW_REFERENCE_INDEX],
  [SCENARIO_STEP_EDITOR_DOCUMENTS_STORE]: ['projectId', 'updatedAt', ROW_REFERENCE_INDEX],
  [MEDIA_LIBRARY_STORE]: [
    'createdAt',
    'kind',
    ROW_REFERENCE_INDEX,
    MEDIA_RECORDING_SOURCE_INDEX,
    MEDIA_PROJECT_ASSET_SOURCE_INDEX,
    DRAFT_EXPIRY_INDEX,
    RETENTION_CLASS_INDEX,
    TRASHED_AT_INDEX,
  ],
  [THUMBNAILS_STORE]: [],
  [IMAGE_WORKSPACES_STORE]: ['updatedAt', ROW_REFERENCE_INDEX, TRASHED_AT_INDEX],
  [IMAGE_WORKSPACE_IDENTITIES_STORE]: [],
  [IMAGE_WORKSPACE_SUMMARIES_STORE]: [],
  [VIDEO_WORKSPACES_STORE]: [
    'updatedAt',
    'usageReferenceKeys',
    ROW_REFERENCE_INDEX,
    REVIEW_WORKSPACE_FORMAT_INDEX,
    TRASHED_AT_INDEX,
  ],
  [VIDEO_REVIEW_IDENTITIES_STORE]: [],
  [VIDEO_WORKSPACE_HISTORY_STORE]: ['aggregateId', ROW_REFERENCE_INDEX],
  [VIDEO_WORKSPACE_DRAFTS_STORE]: ['updatedAt'],
  [AGGREGATE_PRESENTATIONS_STORE]: ['updatedAt'],
  [WEB_SNAPSHOTS_STORE]: ['createdAt', ROW_REFERENCE_INDEX],
  [VIDEO_EFFECT_BUNDLES_STORE]: ['enabled', 'updatedAt'],
  [VIDEO_ANIMATION_PACKAGES_STORE]: ['enabled', 'updatedAt'],
  [VIDEO_VISUAL_PREFERENCES_STORE]: [],
  [VIDEO_GL_TRANSITION_PRESETS_STORE]: ['updatedAt'],
  [PROJECT_EXPORT_INPUTS_STORE]: ['createdAt', ROW_REFERENCE_INDEX],
  [FRAME_ANNOTATION_RASTER_JOBS_STORE]: ['createdAt'],
  [EDITOR_VECTOR_LIBRARY_STORE]: ['kind', 'definitionId', ROW_REFERENCE_INDEX],
  [FONT_LIBRARY_STORE]: [ROW_REFERENCE_INDEX],
  [LIBRARY_FOLDERS_STORE]: ['nameKey', 'parentKey'],
  [LIBRARY_PLACEMENTS_STORE]: ['folderId'],
  [LIBRARY_FOLDER_STATE_STORE]: ['kind'],
  [EDITOR_CUSTOM_SHAPES_STORE]: ['enabled', 'updatedAt'],
  [STATE_MANAGER_STORE]: ['domain', 'updatedAtEpochMs'],
  [NATIVE_TRANSFER_SESSIONS_STORE]: ['createdAt', 'updatedAt'],
  [NATIVE_TRANSFER_CHUNKS_STORE]: ['sessionId'],
  [ASSET_REFS_STORE]: ['createdAt', ROW_REFERENCE_INDEX],
  [ASSET_OWNERS_STORE]: ['assetId', ROW_REFERENCE_INDEX],
  [ASSET_OPERATIONS_STORE]: ['status', 'updatedAt', ROW_REFERENCE_INDEX],
  [VOICE_INPUT_HISTORY_STORE]: [],
  [SYNC_CAPTURE_STORE]: [
    'kind',
    'rootKey',
    'createdAt',
    ROW_REFERENCE_INDEX,
    SYNC_CAPTURE_SCOPE_PHASE_INDEX,
    SYNC_PENDING_SCOPE_DUE_INDEX,
  ],
  [SYNC_OUTBOX_STORE]: ['syncQueueDue', SYNC_QUEUE_SCOPE_STATUS_INDEX],
  [SYNC_CATALOG_CACHE_STORE]: [],
  [SYNC_CONNECTION_STORE]: [],
  [ASSET_RESIDENCY_STORE]: [],
  [SECRET_PROTECTION_STORE]: [],
  [RECORDING_CURSOR_TRAJECTORIES_STORE]: ['recordingId', 'snapshotAssetId'],
  [RECORDING_CURSOR_BLOCKS_STORE]: ['trajectory', 'time'],
  [RECORDING_EVENTS_STORE]: ['kind', 'timeBuckets', 'snapshotAssetId'],
  [SCHEMA_CONTRACTS_STORE]: [],
} as const satisfies Record<(typeof EXPECTED_STORES)[number], readonly string[]>;
