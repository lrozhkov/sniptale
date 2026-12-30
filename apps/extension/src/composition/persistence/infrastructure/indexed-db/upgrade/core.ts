import { installLibraryFolders } from '../library-folders-migration';
import { installSyncQueueSummaryStoreIndexes } from '../sync-queue-index-migration';
import {
  DRAFT_EXPIRY_INDEX,
  DRAFT_EXPIRY_KEY_PATH,
  REFERENCE_INDEX_STORES,
  ROW_REFERENCE_INDEX,
  ROW_REFERENCE_FIELD,
} from '../row-index-contract';
import {
  VOICE_INPUT_HISTORY_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  ASSET_RESIDENCY_STORE,
  DIAGNOSTICS_EVENTS_STORE,
  DIAGNOSTICS_META_STORE,
  EDITOR_CUSTOM_SHAPES_STORE,
  EDITOR_VECTOR_LIBRARY_STORE,
  FONT_LIBRARY_STORE,
  FRAME_ANNOTATION_RASTER_JOBS_STORE,
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  MEDIA_LIBRARY_STORE,
  MEDIA_SOURCE_INDEX_KEY_PATHS,
  RETENTION_CLASS_INDEX,
  REVIEW_WORKSPACE_FORMAT_INDEX,
  TRASHED_AT_INDEX,
  TRASHED_AT_INDEX_KEY_PATHS,
  RETENTION_CLASS_KEY_PATH,
  RETENTION_CLASS_STORES,
  NATIVE_TRANSFER_CHUNKS_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  PROJECT_EXPORTS_STORE,
  RECORDING_TELEMETRY_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  RECORDING_RECOVERY_BLOCKS_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_PENDING_ASSETS_STORE,
  SCENARIO_PROJECT_REVISIONS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  SCHEMA_CONTRACTS_STORE,
  STATE_MANAGER_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CONNECTION_STORE,
  SECRET_PROTECTION_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  VIDEO_EFFECT_BUNDLES_STORE,
  VIDEO_ANIMATION_PACKAGES_STORE,
  VIDEO_VISUAL_PREFERENCES_STORE,
  VIDEO_GL_TRANSITION_PRESETS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_PROJECT_REVISIONS_STORE,
  WEB_SNAPSHOTS_STORE,
} from '../core.stores.ts';
import {
  CURRENT_SCHEMA_CONTRACTS,
  DATABASE_MIGRATIONS,
  buildDatabaseMigrationPlan,
  type DatabaseMigrationDescriptor,
} from '../schema-contracts.ts';
import type { UpgradeDatabase, UpgradeTransaction } from './types.ts';

function createStore(
  db: UpgradeDatabase,
  name: string,
  keyPath: string | string[],
  indexes: readonly string[] = []
) {
  const store = db.createObjectStore(name, { keyPath });
  installSyncQueueSummaryStoreIndexes(name, store);
  if (
    name === SCENARIO_PROJECTS_STORE ||
    RETENTION_CLASS_STORES.some((indexed) => indexed === name)
  )
    store.createIndex(RETENTION_CLASS_INDEX, RETENTION_CLASS_KEY_PATH);
  if (REFERENCE_INDEX_STORES.some((indexed) => indexed === name))
    store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
  if (Object.hasOwn(TRASHED_AT_INDEX_KEY_PATHS, name)) {
    store.createIndex(
      TRASHED_AT_INDEX,
      TRASHED_AT_INDEX_KEY_PATHS[name as keyof typeof TRASHED_AT_INDEX_KEY_PATHS]
    );
  }
  for (const index of indexes) {
    if (index === 'usageReferenceKeys') store.createIndex(index, index, { multiEntry: true });
    else store.createIndex(index, index);
  }
  return store;
}

export function handleDatabaseUpgrade(
  db: UpgradeDatabase,
  oldVersion: number,
  _newVersion: number | null,
  transaction: UpgradeTransaction
): void {
  executeDatabaseUpgrade(db, oldVersion, _newVersion, transaction, DATABASE_MIGRATIONS);
}

export function executeDatabaseUpgrade(
  db: UpgradeDatabase,
  oldVersion: number,
  _newVersion: number | null,
  transaction: UpgradeTransaction,
  migrations: readonly DatabaseMigrationDescriptor[]
): void {
  // The open request reports upgrade failure.
  // Observe its transaction and requests to prevent duplicate unhandled rejections.
  void transaction.done?.catch(() => undefined);
  if (oldVersion === 0) {
    createBetaBaseline(db);
    return;
  }
  const targetVersion = _newVersion ?? oldVersion;
  const plan = buildDatabaseMigrationPlan(oldVersion, targetVersion, migrations);
  if (!plan) {
    transaction.abort();
    throw new Error(`Unsupported beta database migration source: ${oldVersion}`);
  }

  try {
    for (const migration of plan) {
      assertSynchronousMigrationStep(migration.migrate(db, transaction), 'migrate');
      assertSynchronousMigrationStep(migration.validate(db, transaction), 'validate');
    }
    const contracts = transaction.objectStore(SCHEMA_CONTRACTS_STORE);
    for (const contract of CURRENT_SCHEMA_CONTRACTS)
      void Promise.resolve(contracts.put(contract)).catch(() => undefined);
  } catch (error) {
    transaction.abort();
    throw error;
  }
}

function assertSynchronousMigrationStep(result: unknown, step: 'migrate' | 'validate'): void {
  if (result === undefined) return;
  if (result instanceof Promise) void result.catch(() => undefined);
  throw new Error(`Database migration ${step} must synchronously enqueue transaction work`);
}

function createBetaBaseline(db: UpgradeDatabase): void {
  const fonts = db.createObjectStore(FONT_LIBRARY_STORE, { keyPath: 'key' });
  fonts.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
  installLibraryFolders(db);
  const vectors = db.createObjectStore(EDITOR_VECTOR_LIBRARY_STORE, { keyPath: 'key' });
  vectors.createIndex('kind', 'kind');
  vectors.createIndex('definitionId', 'definitionId');
  vectors.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
  createStore(db, STORE_NAME, 'id', ['createdAt']);
  createStore(db, RECORDING_TELEMETRY_STORE, 'recordingId', ['updatedAt']);
  createStore(db, RECORDING_RECOVERY_SESSIONS_STORE, 'id', ['createdAt', 'recoveryId']);
  createStore(db, RECORDING_RECOVERY_BLOCKS_STORE, ['id', 'index'], ['id']);
  createStore(
    db,
    RECORDING_CURSOR_TRAJECTORIES_STORE,
    ['recordingId', 'trajectoryId'],
    ['recordingId', 'snapshotAssetId']
  );
  const cursorBlocks = db.createObjectStore(RECORDING_CURSOR_BLOCKS_STORE, {
    keyPath: ['recordingId', 'trajectoryId', 'sequence'],
  });
  cursorBlocks.createIndex('trajectory', ['recordingId', 'trajectoryId']);
  cursorBlocks.createIndex('time', ['recordingId', 'trajectoryId', 'startTimeUs', 'sequence']);
  const events = db.createObjectStore(RECORDING_EVENTS_STORE, {
    keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'],
  });
  events.createIndex('snapshotAssetId', 'snapshotAssetId');
  events.createIndex('kind', 'kind');
  events.createIndex('timeBuckets', 'timeBuckets', { multiEntry: true });
  createStore(db, DIAGNOSTICS_META_STORE, 'recordingId');
  createStore(db, DIAGNOSTICS_EVENTS_STORE, ['recordingId', 'chunkIndex'], ['recordingId']);
  createStore(db, VIDEO_PROJECTS_STORE, 'id', ['updatedAt', 'usageReferenceKeys']);
  createStore(db, VIDEO_PROJECT_REVISIONS_STORE, 'projectId');
  createStore(db, SCENARIO_PROJECT_REVISIONS_STORE, 'projectId');
  createStore(db, SCENARIO_PROJECTS_STORE, 'id', ['updatedAt']);
  createStore(db, SCENARIO_PROJECT_HISTORY_STORE, ['projectId', 'revision'], ['projectId']);
  createStore(db, SCENARIO_PROJECT_UNITS_STORE, ['projectId', 'unitId', 'revision'], ['projectId']);
  createStore(db, PROJECT_ASSETS_STORE, 'id', ['createdAt', 'originMediaId']);
  createStore(db, SCENARIO_ASSETS_STORE, 'id', [
    'projectId',
    'createdAt',
    'borrowedMediaId',
    'galleryAssetId',
  ]);
  createStore(db, SCENARIO_PENDING_ASSETS_STORE, 'id', ['tabId', 'createdAt']);
  createStore(db, PROJECT_EXPORTS_STORE, 'id', ['projectId', 'createdAt']);
  createStore(db, SCENARIO_EXPORTS_STORE, 'id', ['projectId', 'createdAt']);
  createStore(db, SCENARIO_STEP_EDITOR_DOCUMENTS_STORE, 'stepId', ['projectId', 'updatedAt']);
  const mediaLibrary = createStore(db, MEDIA_LIBRARY_STORE, 'id', ['createdAt', 'kind']);
  for (const [name, keyPath] of Object.entries(MEDIA_SOURCE_INDEX_KEY_PATHS))
    mediaLibrary.createIndex(name, [...keyPath]);
  mediaLibrary.createIndex(DRAFT_EXPIRY_INDEX, DRAFT_EXPIRY_KEY_PATH);
  createStore(db, THUMBNAILS_STORE, 'assetId');
  createStore(db, IMAGE_WORKSPACES_STORE, 'aggregateId', ['updatedAt']);
  createStore(db, IMAGE_WORKSPACE_IDENTITIES_STORE, 'aggregateId');
  createStore(db, IMAGE_WORKSPACE_SUMMARIES_STORE, 'aggregateId');
  createStore(db, VIDEO_WORKSPACES_STORE, 'aggregateId', [
    'updatedAt',
    'usageReferenceKeys',
    REVIEW_WORKSPACE_FORMAT_INDEX,
  ]);
  createStore(db, VIDEO_REVIEW_IDENTITIES_STORE, 'key');
  createStore(db, VIDEO_WORKSPACE_HISTORY_STORE, ['aggregateId', 'ordinal'], ['aggregateId']);
  createStore(db, VIDEO_WORKSPACE_DRAFTS_STORE, 'aggregateId', ['updatedAt']);
  createStore(db, AGGREGATE_PRESENTATIONS_STORE, ['aggregateKind', 'aggregateId'], ['updatedAt']);
  createStore(db, WEB_SNAPSHOTS_STORE, 'id', ['createdAt']);
  createStore(db, VIDEO_EFFECT_BUNDLES_STORE, 'packId', ['enabled', 'updatedAt']);
  createStore(db, VIDEO_ANIMATION_PACKAGES_STORE, 'packId', ['enabled', 'updatedAt']);
  createStore(db, VIDEO_VISUAL_PREFERENCES_STORE, ['kind', 'packId'], []);
  createStore(db, VIDEO_GL_TRANSITION_PRESETS_STORE, 'id', ['updatedAt']);
  createStore(db, PROJECT_EXPORT_INPUTS_STORE, 'jobId', ['createdAt']);
  createStore(db, FRAME_ANNOTATION_RASTER_JOBS_STORE, 'jobId', ['createdAt']);
  createStore(db, EDITOR_CUSTOM_SHAPES_STORE, 'id', ['enabled', 'updatedAt']);
  createStore(db, STATE_MANAGER_STORE, ['domain', 'key'], ['domain', 'updatedAtEpochMs']);
  createStore(db, NATIVE_TRANSFER_SESSIONS_STORE, 'id', ['createdAt', 'updatedAt']);
  createStore(db, NATIVE_TRANSFER_CHUNKS_STORE, ['sessionId', 'chunkIndex'], ['sessionId']);
  createStore(db, ASSET_REFS_STORE, 'assetId', ['createdAt']);
  createStore(db, ASSET_OWNERS_STORE, ['ownerKind', 'ownerId', 'role'], ['assetId']);
  createStore(db, ASSET_OPERATIONS_STORE, 'operationId', ['status', 'updatedAt']);
  createStore(db, VOICE_INPUT_HISTORY_STORE, 'id');
  createStore(db, SYNC_CAPTURE_STORE, 'key', ['kind', 'rootKey', 'createdAt']);
  const outbox = db.createObjectStore(SYNC_OUTBOX_STORE, { keyPath: 'key' });
  installSyncQueueSummaryStoreIndexes(SYNC_OUTBOX_STORE, outbox);
  outbox.createIndex(
    'syncQueueDue',
    [
      'spaceId',
      'connectionGeneration',
      'profileCreatedAt',
      'authorization.incarnation',
      'nextDueAt',
      'key',
    ],
    { unique: false }
  );
  createStore(db, SYNC_CATALOG_CACHE_STORE, 'key');
  createStore(db, SYNC_CONNECTION_STORE, 'key');
  createStore(db, ASSET_RESIDENCY_STORE, 'id');
  createStore(db, SECRET_PROTECTION_STORE, 'key');
  const contracts = db.createObjectStore(SCHEMA_CONTRACTS_STORE, { keyPath: 'domainId' });
  for (const contract of CURRENT_SCHEMA_CONTRACTS)
    void Promise.resolve(contracts.put(contract)).catch(() => undefined);
}
