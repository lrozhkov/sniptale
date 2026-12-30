import { libraryFoldersMigration } from './library-folders-migration';
import { fontLibraryMigration } from './font-library-migration';
import { requireMigrationStores } from './migration-validation';
import {
  estimateProjectOriginalIndexBytes,
  installProjectOriginalKeys,
} from './project-original-index-migration';
import {
  estimateImageCatalogueBytes,
  installImageCatalogueMigration,
} from './image-catalogue-migration';
import {
  estimateLegacyLibraryProjectBytes,
  installLegacyLibraryProjectMigration,
  LEGACY_LIBRARY_PROJECT_MIGRATION_STORES,
} from './legacy-library-projects-migration';
import { editorVectorLibraryMigration } from './vector-library-migration';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  installSyncQueueSummaryIndexes,
  estimateSyncQueueSummaryIndexBytes,
} from './sync-queue-index-migration';
import {
  installDeletionReferenceIndexes,
  estimateDeletionReferenceIndexBytes,
  rebuildVideoDeletionReferences,
  VIDEO_REFERENCE_BACKFILL_STORES,
} from './deletion-index-migration';
import { REFERENCE_INDEX_STORES } from './row-index-contract';
import type { DatabaseMigrationSource, UpgradeDatabase, UpgradeTransaction } from './upgrade/types';
import { ROW_REFERENCE_INDEX } from './row-index-contract';
import { estimateUsageIndexBytes } from './usage-index-migration';
import { estimateDraftExpiryIndexBytes, installDraftExpiryIndex } from './draft-expiry-index';
import type { DatabaseMigrationDescriptor } from './schema-contract-types';
import {
  VIDEO_ANIMATION_PACKAGES_STORE,
  VIDEO_VISUAL_PREFERENCES_STORE,
  VIDEO_GL_TRANSITION_PRESETS_STORE,
  VOICE_INPUT_HISTORY_STORE,
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CONNECTION_STORE,
  SECRET_PROTECTION_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_RESIDENCY_STORE,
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
  TRASHED_AT_STORES,
  RETENTION_CLASS_KEY_PATH,
  RETENTION_CLASS_STORES,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECT_REVISIONS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_PROJECT_REVISIONS_STORE,
  RECORDING_TELEMETRY_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  RECORDING_RECOVERY_BLOCKS_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  STORE_NAME,
} from './core.stores.ts';

/** Released contract-only revisions keep their exact metadata and validation stores. */
function contractOnlyMigration(
  input: Pick<
    DatabaseMigrationDescriptor,
    'domainVersions' | 'fromDatabaseVersion' | 'toDatabaseVersion' | 'stores'
  > & { validationStores: readonly string[]; diagnostic: string }
): DatabaseMigrationDescriptor {
  const { validationStores, diagnostic, ...descriptor } = input;
  return {
    ...descriptor,
    backupCoverage: 'none',
    risk: 'additive',
    estimateAdditionalBytes: async () => 64 * 1024,
    migrate() {
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(db, validationStores, diagnostic);
    },
  };
}

// The beta baseline has no predecessor. Every future database version must append a complete,
// contiguous descriptor and retain the fixtures for every released beta source version.
export const DATABASE_MIGRATIONS: readonly DatabaseMigrationDescriptor[] = [
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 1, to: 2 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 1,
    toDatabaseVersion: 2,
    risk: 'additive',
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    migrate(db) {
      for (const name of [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE]) {
        db.createObjectStore(name, { keyPath: 'aggregateId' }).createIndex(
          'updatedAt',
          'updatedAt'
        );
      }
      return undefined;
    },
    validate(db) {
      if (
        ![VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE].every((name) =>
          db.objectStoreNames.contains(name)
        )
      ) {
        throw new Error('Video workspace schema creation failed.');
      }
      return undefined;
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'scenarioProjects', from: 1, to: 2 }],
    fromDatabaseVersion: 2,
    toDatabaseVersion: 3,
    stores: [SCENARIO_PROJECTS_STORE, SCENARIO_ASSETS_STORE],
    validationStores: [SCENARIO_PROJECTS_STORE, SCENARIO_ASSETS_STORE],
    diagnostic: 'Scenario tour stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 2, to: 3 },
      { domainId: 'scenarioProjects', from: 2, to: 3 },
      { domainId: 'videoProjects', from: 1, to: 2 },
    ],
    fromDatabaseVersion: 3,
    toDatabaseVersion: 4,
    stores: [MEDIA_LIBRARY_STORE, SCENARIO_PROJECTS_STORE, VIDEO_PROJECTS_STORE],
    validationStores: [MEDIA_LIBRARY_STORE, SCENARIO_PROJECTS_STORE, VIDEO_PROJECTS_STORE],
    diagnostic: 'Library trash stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 3, to: 4 }],
    fromDatabaseVersion: 4,
    toDatabaseVersion: 5,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Video speech workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 4, to: 5 }],
    fromDatabaseVersion: 5,
    toDatabaseVersion: 6,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Video watermark workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 5, to: 6 }],
    fromDatabaseVersion: 6,
    toDatabaseVersion: 7,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Video presentation workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 6, to: 7 }],
    fromDatabaseVersion: 7,
    toDatabaseVersion: 8,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Video original speech workspace stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 7, to: 8 },
      { domainId: 'videoProjects', from: 2, to: 3 },
      { domainId: 'scenarioProjects', from: 3, to: 4 },
    ],
    estimateAdditionalBytes: estimateUsageIndexBytes,
    fromDatabaseVersion: 8,
    toDatabaseVersion: 9,
    risk: 'additive',
    stores: [
      VIDEO_PROJECTS_STORE,
      VIDEO_WORKSPACES_STORE,
      PROJECT_ASSETS_STORE,
      SCENARIO_ASSETS_STORE,
    ],
    migrate(_db, transaction) {
      for (const [name, indexes] of [
        [VIDEO_PROJECTS_STORE, ['usageReferenceKeys']],
        [VIDEO_WORKSPACES_STORE, ['usageReferenceKeys']],
        [PROJECT_ASSETS_STORE, ['originMediaId']],
        [SCENARIO_ASSETS_STORE, ['borrowedMediaId', 'galleryAssetId']],
      ] as const) {
        const store = transaction.objectStore(name);
        if (!store.createIndex) throw new Error('Project usage index creation unavailable.');
        for (const index of indexes)
          store.createIndex(index, index, { multiEntry: index === 'usageReferenceKeys' });
      }
      return undefined;
    },
    validate(db) {
      if (
        ![
          VIDEO_PROJECTS_STORE,
          VIDEO_WORKSPACES_STORE,
          PROJECT_ASSETS_STORE,
          SCENARIO_ASSETS_STORE,
        ].every((name) => db.objectStoreNames.contains(name))
      )
        throw new Error('Project usage index stores are unavailable.');
      return undefined;
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 8, to: 9 }],
    fromDatabaseVersion: 9,
    toDatabaseVersion: 10,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Presentation join workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 9, to: 10 }],
    fromDatabaseVersion: 10,
    toDatabaseVersion: 11,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Presentation edge workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 10, to: 11 }],
    fromDatabaseVersion: 11,
    toDatabaseVersion: 12,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Scene appearance workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 11, to: 12 }],
    fromDatabaseVersion: 12,
    toDatabaseVersion: 13,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Window zoom workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 12, to: 13 }],
    fromDatabaseVersion: 13,
    toDatabaseVersion: 14,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Text document workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 13, to: 14 }],
    fromDatabaseVersion: 14,
    toDatabaseVersion: 15,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Source mute workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 14, to: 15 }],
    fromDatabaseVersion: 15,
    toDatabaseVersion: 16,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Text provenance workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 15, to: 16 }],
    fromDatabaseVersion: 16,
    toDatabaseVersion: 17,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    diagnostic: 'Source gain operation workspace stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 16, to: 17 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 17,
    toDatabaseVersion: 18,
    risk: 'additive',
    stores: [VIDEO_WORKSPACE_HISTORY_STORE],
    migrate(db) {
      const store = db.createObjectStore(VIDEO_WORKSPACE_HISTORY_STORE, {
        keyPath: ['aggregateId', 'ordinal'],
      });
      store.createIndex('aggregateId', 'aggregateId');
      return undefined;
    },
    validate(db) {
      if (!db.objectStoreNames.contains(VIDEO_WORKSPACE_HISTORY_STORE))
        throw new Error('Video workspace history store is unavailable.');
      return undefined;
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'scenarioProjects', from: 4, to: 5 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 18,
    toDatabaseVersion: 19,
    risk: 'additive',
    stores: [SCENARIO_PROJECT_HISTORY_STORE],
    migrate(db) {
      const store = db.createObjectStore(SCENARIO_PROJECT_HISTORY_STORE, {
        keyPath: ['projectId', 'revision'],
      });
      store.createIndex('projectId', 'projectId');
      return undefined;
    },
    validate(db) {
      if (!db.objectStoreNames.contains(SCENARIO_PROJECT_HISTORY_STORE))
        throw new Error('Scenario project history store is unavailable.');
      return undefined;
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'scenarioProjects', from: 5, to: 6 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 19,
    toDatabaseVersion: 20,
    risk: 'additive',
    stores: [SCENARIO_PROJECT_UNITS_STORE],
    migrate(db) {
      const store = db.createObjectStore(SCENARIO_PROJECT_UNITS_STORE, {
        keyPath: ['projectId', 'unitId', 'revision'],
      });
      store.createIndex('projectId', 'projectId');
      return undefined;
    },
    validate(db) {
      if (!db.objectStoreNames.contains(SCENARIO_PROJECT_UNITS_STORE))
        throw new Error('Scenario project units store is unavailable.');
      return undefined;
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 17, to: 18 }],
    fromDatabaseVersion: 20,
    toDatabaseVersion: 21,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      PROJECT_ASSETS_STORE,
    ],
    diagnostic: 'Annotation effect workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 18, to: 19 }],
    fromDatabaseVersion: 21,
    toDatabaseVersion: 22,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'PCM speech workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 19, to: 20 }],
    fromDatabaseVersion: 22,
    toDatabaseVersion: 23,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Action audio workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 20, to: 21 },
      { domainId: 'scenarioProjects', from: 6, to: 7 },
    ],
    fromDatabaseVersion: 23,
    toDatabaseVersion: 24,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
    ],
    diagnostic: 'Bounded editor history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'assetGraph', from: 1, to: 2 }],
    fromDatabaseVersion: 24,
    toDatabaseVersion: 25,
    stores: [ASSET_OPERATIONS_STORE],
    validationStores: [ASSET_OPERATIONS_STORE],
    diagnostic: 'Private source retirement outbox is unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'assetGraph', from: 2, to: 3 }],
    fromDatabaseVersion: 25,
    toDatabaseVersion: 26,
    stores: [ASSET_OPERATIONS_STORE],
    validationStores: [ASSET_OPERATIONS_STORE],
    diagnostic: 'Known-source publication recovery is unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'recordings', from: 1, to: 2 },
      { domainId: 'mediaLibrary', from: 21, to: 22 },
      { domainId: 'videoProjects', from: 3, to: 4 },
    ],
    fromDatabaseVersion: 26,
    toDatabaseVersion: 27,
    stores: [
      RECORDING_TELEMETRY_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
    ],
    validationStores: [
      RECORDING_TELEMETRY_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
    ],
    diagnostic: 'Interaction authoring stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 22, to: 23 },
      { domainId: 'videoProjects', from: 4, to: 5 },
    ],
    fromDatabaseVersion: 27,
    toDatabaseVersion: 28,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
    ],
    diagnostic: 'Camera policy stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 23, to: 24 }],
    fromDatabaseVersion: 28,
    toDatabaseVersion: 29,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Review project metadata stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 24, to: 25 }],
    fromDatabaseVersion: 29,
    toDatabaseVersion: 30,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Source crop workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 25, to: 26 }],
    fromDatabaseVersion: 30,
    toDatabaseVersion: 31,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Workspace color stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 26, to: 27 }],
    fromDatabaseVersion: 31,
    toDatabaseVersion: 32,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Track control stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'recordings', from: 2, to: 3 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 32,
    toDatabaseVersion: 33,
    risk: 'additive',
    stores: [RECORDING_RECOVERY_SESSIONS_STORE, RECORDING_RECOVERY_BLOCKS_STORE],
    migrate(db) {
      db.createObjectStore(RECORDING_RECOVERY_SESSIONS_STORE, { keyPath: 'id' }).createIndex(
        'createdAt',
        'createdAt'
      );
      db.createObjectStore(RECORDING_RECOVERY_BLOCKS_STORE, {
        keyPath: ['id', 'index'],
      }).createIndex('id', 'id');
      return undefined;
    },
    validate(db) {
      if (
        ![RECORDING_RECOVERY_SESSIONS_STORE, RECORDING_RECOVERY_BLOCKS_STORE].every((name) =>
          db.objectStoreNames.contains(name)
        )
      ) {
        throw new Error('Recording recovery stores are unavailable.');
      }
      return undefined;
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'scenarioProjects', from: 7, to: 8 }],
    fromDatabaseVersion: 33,
    toDatabaseVersion: 34,
    stores: [SCENARIO_PROJECTS_STORE, SCENARIO_PROJECT_HISTORY_STORE, SCENARIO_PROJECT_UNITS_STORE],
    validationStores: [
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
    ],
    diagnostic: 'Scenario framing stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'voiceInputHistory', from: 0, to: 1 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 34,
    toDatabaseVersion: 35,
    risk: 'additive',
    stores: [VOICE_INPUT_HISTORY_STORE],
    migrate(db) {
      db.createObjectStore(VOICE_INPUT_HISTORY_STORE, { keyPath: 'id' });
      return undefined;
    },
    validate(db) {
      if (!db.objectStoreNames.contains(VOICE_INPUT_HISTORY_STORE))
        throw new Error('Voice history store is unavailable.');
      return undefined;
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 27, to: 28 }],
    fromDatabaseVersion: 35,
    toDatabaseVersion: 36,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Quick project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 28, to: 29 },
      { domainId: 'videoProjects', from: 5, to: 6 },
    ],
    fromDatabaseVersion: 36,
    toDatabaseVersion: 37,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    diagnostic: 'Camera project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 29, to: 30 },
      { domainId: 'videoProjects', from: 6, to: 7 },
    ],
    fromDatabaseVersion: 37,
    toDatabaseVersion: 38,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    diagnostic: 'Camera project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 30, to: 31 },
      { domainId: 'videoProjects', from: 7, to: 8 },
    ],
    fromDatabaseVersion: 38,
    toDatabaseVersion: 39,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    validationStores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_PROJECTS_STORE],
    diagnostic: 'Camera project stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'syncCapture', from: 0, to: 1 },
      { domainId: 'videoProjects', from: 8, to: 9 },
    ],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 39,
    toDatabaseVersion: 40,
    risk: 'additive',
    stores: [SYNC_CAPTURE_STORE, VIDEO_PROJECT_REVISIONS_STORE],
    migrate(db) {
      const store = db.createObjectStore(SYNC_CAPTURE_STORE, { keyPath: 'key' });
      for (const index of ['kind', 'rootKey', 'createdAt']) store.createIndex(index, index);
      db.createObjectStore(VIDEO_PROJECT_REVISIONS_STORE, { keyPath: 'projectId' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SYNC_CAPTURE_STORE, VIDEO_PROJECT_REVISIONS_STORE],
        'Sync capture or project revision store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'syncCapture', from: 1, to: 2 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 40,
    toDatabaseVersion: 41,
    risk: 'additive',
    stores: [SYNC_OUTBOX_STORE],
    migrate(db) {
      db.createObjectStore(SYNC_OUTBOX_STORE, { keyPath: 'key' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(db, [SYNC_OUTBOX_STORE], 'Sync outbox store is unavailable.');
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'syncCapture', from: 2, to: 3 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 41,
    toDatabaseVersion: 42,
    risk: 'additive',
    stores: [SYNC_CATALOG_CACHE_STORE],
    migrate(db) {
      db.createObjectStore(SYNC_CATALOG_CACHE_STORE, { keyPath: 'key' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SYNC_CATALOG_CACHE_STORE],
        'Sync catalog cache store is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'syncCapture', from: 3, to: 4 }],
    fromDatabaseVersion: 42,
    toDatabaseVersion: 43,
    stores: [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE, SYNC_CATALOG_CACHE_STORE],
    validationStores: [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE, SYNC_CATALOG_CACHE_STORE],
    diagnostic: 'Sync queue control stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'syncCapture', from: 4, to: 5 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 43,
    toDatabaseVersion: 44,
    risk: 'additive',
    stores: [SYNC_CONNECTION_STORE],
    migrate(db) {
      db.createObjectStore(SYNC_CONNECTION_STORE, { keyPath: 'key' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE, SYNC_CATALOG_CACHE_STORE, SYNC_CONNECTION_STORE],
        'Sync connection stores are unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'syncCapture', from: 5, to: 6 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 44,
    toDatabaseVersion: 45,
    risk: 'additive',
    stores: [SYNC_OUTBOX_STORE],
    migrate(_db, transaction) {
      const store = transaction.objectStore(SYNC_OUTBOX_STORE);
      if (!store.createIndex) throw new Error('Sync queue due index creation unavailable.');
      store.createIndex(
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
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SYNC_OUTBOX_STORE],
        'Sync queue due store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'assetGraph', from: 3, to: 4 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 45,
    toDatabaseVersion: 46,
    risk: 'additive',
    stores: [ASSET_RESIDENCY_STORE],
    migrate(db) {
      db.createObjectStore(ASSET_RESIDENCY_STORE, { keyPath: 'id' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [ASSET_RESIDENCY_STORE],
        'Asset residency store is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 31, to: 32 }],
    fromDatabaseVersion: 46,
    toDatabaseVersion: 47,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Text placement stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'recordings', from: 3, to: 4 },
      { domainId: 'mediaLibrary', from: 32, to: 33 },
      { domainId: 'assetGraph', from: 4, to: 5 },
      { domainId: 'videoProjects', from: 9, to: 10 },
      { domainId: 'scenarioProjects', from: 8, to: 9 },
      { domainId: 'snapshots', from: 1, to: 2 },
      { domainId: 'syncCapture', from: 6, to: 7 },
    ],
    estimateAdditionalBytes: estimateDeletionReferenceIndexBytes,
    fromDatabaseVersion: 47,
    toDatabaseVersion: 48,
    risk: 'additive',
    stores: [...REFERENCE_INDEX_STORES, RECORDING_RECOVERY_SESSIONS_STORE],
    migrate(_db, transaction) {
      return installDeletionReferenceIndexes(transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        REFERENCE_INDEX_STORES,
        'Deletion reference stores are unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'syncCapture', from: 7, to: 8 }],
    fromDatabaseVersion: 48,
    toDatabaseVersion: 49,
    stores: [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE, SYNC_CONNECTION_STORE],
    validationStores: [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE, SYNC_CONNECTION_STORE],
    diagnostic: 'Sync checkpoint stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'secretProtection', from: 0, to: 1 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 49,
    toDatabaseVersion: 50,
    risk: 'additive',
    stores: [SECRET_PROTECTION_STORE],
    migrate(db) {
      db.createObjectStore(SECRET_PROTECTION_STORE, { keyPath: 'key' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SECRET_PROTECTION_STORE],
        'Secret protection store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'syncCapture', from: 8, to: 9 }],
    estimateAdditionalBytes: estimateSyncQueueSummaryIndexBytes,
    fromDatabaseVersion: 50,
    toDatabaseVersion: 51,
    risk: 'additive',
    stores: [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE],
    migrate(_db, transaction) {
      return installSyncQueueSummaryIndexes(transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SYNC_CAPTURE_STORE, SYNC_OUTBOX_STORE],
        'Sync queue summary stores are unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'recordings', from: 4, to: 5 },
      { domainId: 'assetGraph', from: 5, to: 6 },
      { domainId: 'mediaLibrary', from: 33, to: 34 },
      { domainId: 'scenarioProjects', from: 9, to: 10 },
      { domainId: 'snapshots', from: 2, to: 3 },
      { domainId: 'syncCapture', from: 9, to: 10 },
      { domainId: 'videoProjects', from: 10, to: 11 },
    ],
    estimateAdditionalBytes: estimateDeletionReferenceIndexBytes,
    fromDatabaseVersion: 51,
    toDatabaseVersion: 52,
    risk: 'additive',
    stores: [
      ...REFERENCE_INDEX_STORES,
      RECORDING_RECOVERY_SESSIONS_STORE,
      RECORDING_CURSOR_TRAJECTORIES_STORE,
      RECORDING_CURSOR_BLOCKS_STORE,
    ],
    migrate(db, transaction) {
      // WT2 used physical47/48 before the branches merged. Preserve its existing history.
      if (!db.objectStoreNames.contains(RECORDING_CURSOR_TRAJECTORIES_STORE)) {
        db.createObjectStore(RECORDING_CURSOR_TRAJECTORIES_STORE, {
          keyPath: ['recordingId', 'trajectoryId'],
        }).createIndex('recordingId', 'recordingId');
      }
      ensureSnapshotAssetIndex(transaction, RECORDING_CURSOR_TRAJECTORIES_STORE);
      if (!db.objectStoreNames.contains(RECORDING_CURSOR_BLOCKS_STORE)) {
        const blocks = db.createObjectStore(RECORDING_CURSOR_BLOCKS_STORE, {
          keyPath: ['recordingId', 'trajectoryId', 'sequence'],
        });
        blocks.createIndex('trajectory', ['recordingId', 'trajectoryId']);
        blocks.createIndex('time', ['recordingId', 'trajectoryId', 'startTimeUs', 'sequence']);
      }
      if (transaction.objectStore(STORE_NAME).indexNames?.contains(ROW_REFERENCE_INDEX) === false)
        installDeletionReferenceIndexes(transaction);
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [RECORDING_CURSOR_TRAJECTORIES_STORE, RECORDING_CURSOR_BLOCKS_STORE],
        'Cursor trajectory stores are unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'recordings', from: 5, to: 6 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 52,
    toDatabaseVersion: 53,
    risk: 'additive',
    stores: [RECORDING_EVENTS_STORE],
    migrate(db, transaction) {
      if (!db.objectStoreNames.contains(RECORDING_EVENTS_STORE)) {
        const events = db.createObjectStore(RECORDING_EVENTS_STORE, {
          keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'],
        });
        events.createIndex('kind', 'kind');
        events.createIndex('timeBuckets', 'timeBuckets', { multiEntry: true });
      }
      ensureSnapshotAssetIndex(transaction, RECORDING_EVENTS_STORE);
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [RECORDING_EVENTS_STORE],
        'Recording events store is unavailable.'
      );
    },
  },

  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'effects', from: 1, to: 2 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 53,
    toDatabaseVersion: 54,
    risk: 'additive',
    stores: [VIDEO_ANIMATION_PACKAGES_STORE],
    migrate(db) {
      const store = db.createObjectStore(VIDEO_ANIMATION_PACKAGES_STORE, { keyPath: 'packId' });
      store.createIndex('enabled', 'enabled');
      store.createIndex('updatedAt', 'updatedAt');
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [VIDEO_ANIMATION_PACKAGES_STORE],
        'Animation package store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'effects', from: 2, to: 3 }],
    estimateAdditionalBytes: estimateVisualPreferenceCopyBytes,
    fromDatabaseVersion: 54,
    toDatabaseVersion: 55,
    risk: 'additive',
    stores: [VIDEO_ANIMATION_PACKAGES_STORE, VIDEO_VISUAL_PREFERENCES_STORE],
    migrate(db, transaction) {
      ensureAnimationNamespace(db);
      db.createObjectStore(VIDEO_VISUAL_PREFERENCES_STORE, { keyPath: ['kind', 'packId'] });
      // Enqueue the source cursor synchronously. Its requests keep the native upgrade transaction alive.
      void copyAnimationPreferences(transaction).catch(() => {
        try {
          transaction.abort();
        } catch {
          /* A failed native request can already have aborted it. */
        }
      });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [VIDEO_ANIMATION_PACKAGES_STORE, VIDEO_VISUAL_PREFERENCES_STORE],
        'Visual preference store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'effects', from: 3, to: 4 }],
    estimateAdditionalBytes: async () => 64 * 1024,
    fromDatabaseVersion: 55,
    toDatabaseVersion: 56,
    risk: 'additive',
    stores: [VIDEO_GL_TRANSITION_PRESETS_STORE],
    migrate(db) {
      ensureAnimationNamespace(db);
      if (!db.objectStoreNames.contains(VIDEO_VISUAL_PREFERENCES_STORE))
        db.createObjectStore(VIDEO_VISUAL_PREFERENCES_STORE, { keyPath: ['kind', 'packId'] });
      db.createObjectStore(VIDEO_GL_TRANSITION_PRESETS_STORE, { keyPath: 'id' }).createIndex(
        'updatedAt',
        'updatedAt'
      );
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [VIDEO_GL_TRANSITION_PRESETS_STORE],
        'GL preset store is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 34, to: 35 },
      { domainId: 'videoProjects', from: 11, to: 12 },
    ],
    fromDatabaseVersion: 56,
    toDatabaseVersion: 57,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Audio processing project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 35, to: 36 },
      { domainId: 'videoProjects', from: 12, to: 13 },
    ],
    fromDatabaseVersion: 57,
    toDatabaseVersion: 58,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Spatial focus project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 36, to: 37 }],
    fromDatabaseVersion: 58,
    toDatabaseVersion: 59,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Freeze frame project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 37, to: 38 },
      { domainId: 'scenarioProjects', from: 10, to: 11 },
    ],
    fromDatabaseVersion: 59,
    toDatabaseVersion: 60,
    stores: [IMAGE_WORKSPACES_STORE, SCENARIO_STEP_EDITOR_DOCUMENTS_STORE],
    validationStores: [IMAGE_WORKSPACES_STORE, SCENARIO_STEP_EDITOR_DOCUMENTS_STORE],
    diagnostic: 'Retained raster document stores are unavailable.',
  }),
  editorVectorLibraryMigration,
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 39, to: 40 }],
    fromDatabaseVersion: 61,
    toDatabaseVersion: 62,
    risk: 'additive',
    stores: [IMAGE_WORKSPACE_IDENTITIES_STORE],
    estimateAdditionalBytes: async () => 64 * 1024,
    migrate(db) {
      db.createObjectStore(IMAGE_WORKSPACE_IDENTITIES_STORE, { keyPath: 'aggregateId' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [IMAGE_WORKSPACE_IDENTITIES_STORE],
        'Image lifetime store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'scenarioProjects', from: 12, to: 13 }],
    fromDatabaseVersion: 62,
    toDatabaseVersion: 63,
    risk: 'additive',
    stores: [SCENARIO_PROJECT_REVISIONS_STORE],
    estimateAdditionalBytes: async () => 64 * 1024,
    migrate(db) {
      db.createObjectStore(SCENARIO_PROJECT_REVISIONS_STORE, { keyPath: 'projectId' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SCENARIO_PROJECT_REVISIONS_STORE],
        'Scenario revision store is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'scenarioProjects', from: 13, to: 14 }],
    fromDatabaseVersion: 63,
    toDatabaseVersion: 64,
    stores: [SCENARIO_PROJECTS_STORE, SCENARIO_PROJECT_HISTORY_STORE, SCENARIO_PROJECT_UNITS_STORE],
    validationStores: [
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
    ],
    diagnostic: 'Scenario editing history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'videoProjects', from: 13, to: 14 }],
    fromDatabaseVersion: 64,
    toDatabaseVersion: 65,
    stores: [VIDEO_PROJECTS_STORE],
    validationStores: [VIDEO_PROJECTS_STORE, VIDEO_PROJECT_REVISIONS_STORE],
    diagnostic: 'Video project history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'videoProjects', from: 14, to: 15 }],
    fromDatabaseVersion: 65,
    toDatabaseVersion: 66,
    stores: [VIDEO_PROJECTS_STORE],
    validationStores: [VIDEO_PROJECTS_STORE, VIDEO_PROJECT_REVISIONS_STORE],
    diagnostic: 'Video project inline history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 40, to: 41 }],
    fromDatabaseVersion: 66,
    toDatabaseVersion: 67,
    stores: [IMAGE_WORKSPACES_STORE],
    validationStores: [IMAGE_WORKSPACES_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE],
    diagnostic: 'Image packed history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 41, to: 42 },
      { domainId: 'videoProjects', from: 15, to: 16 },
      { domainId: 'scenarioProjects', from: 14, to: 15 },
    ],
    fromDatabaseVersion: 67,
    toDatabaseVersion: 68,
    stores: [
      IMAGE_WORKSPACES_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_PROJECTS_STORE,
      SCENARIO_PROJECTS_STORE,
    ],
    validationStores: [
      IMAGE_WORKSPACES_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
      SCENARIO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Editor history capacity stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 42, to: 43 }],
    fromDatabaseVersion: 68,
    toDatabaseVersion: 69,
    stores: [IMAGE_WORKSPACES_STORE],
    validationStores: [IMAGE_WORKSPACES_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE],
    diagnostic: 'Image raster history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 43, to: 44 }],
    fromDatabaseVersion: 69,
    toDatabaseVersion: 70,
    stores: [VIDEO_WORKSPACES_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Quick-edit workspace stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 44, to: 45 }],
    fromDatabaseVersion: 70,
    toDatabaseVersion: 71,
    risk: 'additive',
    stores: [VIDEO_REVIEW_IDENTITIES_STORE],
    estimateAdditionalBytes: async () => 64 * 1024,
    migrate(db) {
      db.createObjectStore(VIDEO_REVIEW_IDENTITIES_STORE, { keyPath: 'key' });
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [VIDEO_REVIEW_IDENTITIES_STORE],
        'Quick Edit lifetime store is unavailable.'
      );
    },
  },
  {
    backupCoverage: 'full',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 45, to: 46 },
      { domainId: 'assetGraph', from: 6, to: 7 },
    ],
    fromDatabaseVersion: 71,
    toDatabaseVersion: 72,
    risk: 'transforming',
    stores: LEGACY_LIBRARY_PROJECT_MIGRATION_STORES,
    estimateAdditionalBytes: estimateLegacyLibraryProjectBytes,
    migrate(_database, transaction) {
      return installLegacyLibraryProjectMigration(transaction);
    },
    validate(database) {
      return requireMigrationStores(
        database,
        [...LEGACY_LIBRARY_PROJECT_MIGRATION_STORES, SYNC_CAPTURE_STORE],
        'Legacy Library project stores are unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 46, to: 47 }],
    fromDatabaseVersion: 72,
    toDatabaseVersion: 73,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Source style workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 47, to: 48 }],
    fromDatabaseVersion: 73,
    toDatabaseVersion: 74,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Focus keyframe workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 48, to: 49 }],
    fromDatabaseVersion: 74,
    toDatabaseVersion: 75,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery style inheritance and transition workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 49, to: 50 }],
    fromDatabaseVersion: 75,
    toDatabaseVersion: 76,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery 3D composition workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 50, to: 51 }],
    fromDatabaseVersion: 76,
    toDatabaseVersion: 77,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery zoom key motion blur workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 51, to: 52 }],
    fromDatabaseVersion: 77,
    toDatabaseVersion: 78,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery cursor appearance workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 52, to: 53 }],
    fromDatabaseVersion: 78,
    toDatabaseVersion: 79,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery annotation text anchor workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 53, to: 54 }],
    fromDatabaseVersion: 79,
    toDatabaseVersion: 80,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery audio anchor workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 54, to: 55 }],
    fromDatabaseVersion: 80,
    toDatabaseVersion: 81,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Gallery interaction anchor workspace stores are unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 55, to: 56 }],
    fromDatabaseVersion: 81,
    toDatabaseVersion: 82,
    risk: 'additive',
    stores: [MEDIA_LIBRARY_STORE],
    async estimateAdditionalBytes(source) {
      const store = source?.transaction(MEDIA_LIBRARY_STORE, 'readonly').store;
      if (!store?.count) throw new Error('Media source migration requires a row count.');
      const count = await store.count();
      // Reserve space for index keys and primary keys without loading stored media bodies.
      const bytes = 64 * 1024 + count * 2 * 1024;
      if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(bytes))
        throw new Error('Media source index size estimate is invalid.');
      return bytes;
    },
    migrate(_db, transaction) {
      const store = transaction.objectStore(MEDIA_LIBRARY_STORE);
      if (!store.createIndex) throw new Error('Media source index creation is unavailable.');
      for (const [name, keyPath] of Object.entries(MEDIA_SOURCE_INDEX_KEY_PATHS)) {
        if (!store.indexNames?.contains(name)) store.createIndex(name, [...keyPath]);
      }
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [MEDIA_LIBRARY_STORE],
        'Media source index store is missing.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 56, to: 57 }],
    estimateAdditionalBytes: estimateDraftExpiryIndexBytes,
    fromDatabaseVersion: 82,
    toDatabaseVersion: 83,
    risk: 'additive',
    stores: [MEDIA_LIBRARY_STORE],
    migrate(_db, transaction) {
      return installDraftExpiryIndex(transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [MEDIA_LIBRARY_STORE],
        'Draft expiry index store is missing.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 57, to: 58 }],
    fromDatabaseVersion: 83,
    toDatabaseVersion: 84,
    stores: [MEDIA_LIBRARY_STORE, IMAGE_WORKSPACES_STORE],
    validationStores: [MEDIA_LIBRARY_STORE, IMAGE_WORKSPACES_STORE],
    diagnostic: 'Provenance URL storage is unavailable.',
  }),
  {
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'videoProjects', from: 16, to: 17 }],
    estimateAdditionalBytes: (source) =>
      estimateDeletionReferenceIndexBytes(source, VIDEO_REFERENCE_BACKFILL_STORES),
    fromDatabaseVersion: 84,
    toDatabaseVersion: 85,
    risk: 'additive',
    stores: VIDEO_REFERENCE_BACKFILL_STORES,
    migrate(_db, transaction) {
      return rebuildVideoDeletionReferences(transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        VIDEO_REFERENCE_BACKFILL_STORES,
        'Video reference stores are unavailable.'
      );
    },
  },
  {
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'recordings', from: 6, to: 7 },
      { domainId: 'mediaLibrary', from: 58, to: 59 },
      { domainId: 'videoProjects', from: 17, to: 18 },
    ],
    async estimateAdditionalBytes(source) {
      if (!source) throw new Error('Retention index migration requires row counts.');
      let bytes = 64 * 1024;
      for (const name of RETENTION_CLASS_STORES) {
        const store = source.transaction(name, 'readonly').store;
        if (!store.count) throw new Error('Retention index store count is unavailable.');
        const count = await store.count();
        if (!Number.isSafeInteger(count) || count < 0)
          throw new Error('Retention index store count is invalid.');
        bytes += count * 2048;
      }
      if (!Number.isSafeInteger(bytes)) throw new Error('Retention index size is invalid.');
      return bytes;
    },
    fromDatabaseVersion: 85,
    toDatabaseVersion: 86,
    risk: 'additive',
    stores: RETENTION_CLASS_STORES,
    migrate(_db, transaction) {
      for (const name of RETENTION_CLASS_STORES) {
        const store = transaction.objectStore(name);
        if (!store.createIndex) throw new Error('Retention index creation is unavailable.');
        if (!store.indexNames?.contains(RETENTION_CLASS_INDEX))
          store.createIndex(RETENTION_CLASS_INDEX, RETENTION_CLASS_KEY_PATH);
      }
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        RETENTION_CLASS_STORES,
        'Retention stores are unavailable.'
      );
    },
  },
  {
    fromDatabaseVersion: 86,
    toDatabaseVersion: 87,
    domainVersions: [{ domainId: 'scenarioProjects', from: 15, to: 16 }],
    stores: [SCENARIO_PROJECTS_STORE],
    risk: 'additive',
    backupCoverage: 'none',
    async estimateAdditionalBytes(source) {
      const count = await source?.transaction(SCENARIO_PROJECTS_STORE, 'readonly').store.count?.();
      if (count === undefined || !Number.isSafeInteger(count) || count < 0)
        throw new Error('Scenario retention index requires a valid row count.');
      const bytes = 64 * 1024 + count * 2048;
      if (!Number.isSafeInteger(bytes))
        throw new Error('Scenario retention index size is invalid.');
      return bytes;
    },
    migrate(_db, transaction) {
      const store = transaction.objectStore(SCENARIO_PROJECTS_STORE);
      if (!store.createIndex) throw new Error('Scenario retention index creation is unavailable.');
      if (!store.indexNames?.contains(RETENTION_CLASS_INDEX))
        store.createIndex(RETENTION_CLASS_INDEX, RETENTION_CLASS_KEY_PATH);
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [SCENARIO_PROJECTS_STORE],
        'Scenario retention store is unavailable.'
      );
    },
  },
  {
    fromDatabaseVersion: 87,
    toDatabaseVersion: 88,
    domainVersions: [{ domainId: 'mediaLibrary', from: 59, to: 60 }],
    stores: [VIDEO_WORKSPACES_STORE],
    risk: 'additive',
    backupCoverage: 'none',
    async estimateAdditionalBytes(source) {
      if (!source) throw new Error('Quick Edit format index requires a source database.');
      let store;
      try {
        store = source.transaction(VIDEO_WORKSPACES_STORE, 'readonly').store;
      } catch (error) {
        // The original beta source predates the workspace store.
        if (error instanceof DOMException && error.name === 'NotFoundError') return 64 * 1024;
        throw error;
      }
      const count = await store.count?.();
      if (count === undefined || !Number.isSafeInteger(count) || count < 0)
        throw new Error('Quick Edit format index requires a valid row count.');
      const bytes = 64 * 1024 + count * 2048;
      if (!Number.isSafeInteger(bytes)) throw new Error('Quick Edit format index size is invalid.');
      return bytes;
    },
    migrate(_db, transaction) {
      const store = transaction.objectStore(VIDEO_WORKSPACES_STORE);
      if (!store.createIndex) throw new Error('Quick Edit format index creation is unavailable.');
      if (!store.indexNames?.contains(REVIEW_WORKSPACE_FORMAT_INDEX))
        store.createIndex(REVIEW_WORKSPACE_FORMAT_INDEX, REVIEW_WORKSPACE_FORMAT_INDEX);
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [VIDEO_WORKSPACES_STORE],
        'Quick Edit store is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 60, to: 61 },
      { domainId: 'videoProjects', from: 18, to: 19 },
    ],
    fromDatabaseVersion: 88,
    toDatabaseVersion: 89,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Camera anchor project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 61, to: 62 },
      { domainId: 'videoProjects', from: 19, to: 20 },
    ],
    fromDatabaseVersion: 89,
    toDatabaseVersion: 90,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Camera framing project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 62, to: 63 }],
    fromDatabaseVersion: 90,
    toDatabaseVersion: 91,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Source batch history stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 63, to: 64 }],
    fromDatabaseVersion: 91,
    toDatabaseVersion: 92,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Mixed timeline batch history stores are unavailable.',
  }),
  {
    fromDatabaseVersion: 92,
    toDatabaseVersion: 93,
    domainVersions: [
      { domainId: 'mediaLibrary', from: 64, to: 65 },
      { domainId: 'videoProjects', from: 20, to: 21 },
    ],
    stores: TRASHED_AT_STORES,
    risk: 'additive',
    backupCoverage: 'none',
    async estimateAdditionalBytes(source) {
      if (!source) throw new Error('Trash index migration requires a source database.');
      let bytes = 64 * 1024;
      for (const name of TRASHED_AT_STORES) {
        let store;
        try {
          store = source.transaction(name, 'readonly').store;
        } catch (error) {
          // Older beta sources predate some workspace stores created in earlier steps.
          if (error instanceof DOMException && error.name === 'NotFoundError') continue;
          throw error;
        }
        const count = await store.count?.();
        if (count === undefined || !Number.isSafeInteger(count) || count < 0)
          throw new Error('Trash index store count is invalid.');
        bytes += count * 2048;
      }
      if (!Number.isSafeInteger(bytes)) throw new Error('Trash index size is invalid.');
      return bytes;
    },
    migrate(_db, transaction) {
      for (const name of TRASHED_AT_STORES) {
        const store = transaction.objectStore(name);
        if (!store.createIndex) throw new Error('Trash index creation is unavailable.');
        if (!store.indexNames?.contains(TRASHED_AT_INDEX))
          store.createIndex(TRASHED_AT_INDEX, TRASHED_AT_INDEX_KEY_PATHS[name]);
      }
      return undefined;
    },
    validate(db) {
      return requireMigrationStores(db, TRASHED_AT_STORES, 'Trash index stores are unavailable.');
    },
  },
  {
    fromDatabaseVersion: 93,
    toDatabaseVersion: 94,
    domainVersions: [{ domainId: 'mediaLibrary', from: 65, to: 66 }],
    stores: [IMAGE_WORKSPACES_STORE, IMAGE_WORKSPACE_SUMMARIES_STORE],
    risk: 'additive',
    backupCoverage: 'none',
    estimateAdditionalBytes: estimateImageCatalogueBytes,
    migrate(db, transaction) {
      return installImageCatalogueMigration(db, transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [IMAGE_WORKSPACES_STORE, IMAGE_WORKSPACE_SUMMARIES_STORE],
        'Image workspace summary store is unavailable.'
      );
    },
  },
  {
    fromDatabaseVersion: 94,
    toDatabaseVersion: 95,
    domainVersions: [{ domainId: 'mediaLibrary', from: 66, to: 67 }],
    stores: [MEDIA_LIBRARY_STORE],
    risk: 'additive',
    backupCoverage: 'none',
    estimateAdditionalBytes: estimateProjectOriginalIndexBytes,
    migrate(_db, transaction) {
      return installProjectOriginalKeys(transaction);
    },
    validate(db) {
      return requireMigrationStores(
        db,
        [MEDIA_LIBRARY_STORE],
        'Media original index is unavailable.'
      );
    },
  },
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 67, to: 68 }],
    fromDatabaseVersion: 95,
    toDatabaseVersion: 96,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Freeze audio placement workspace stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [
      { domainId: 'mediaLibrary', from: 68, to: 69 },
      { domainId: 'videoProjects', from: 21, to: 22 },
    ],
    fromDatabaseVersion: 96,
    toDatabaseVersion: 97,
    stores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      VIDEO_PROJECTS_STORE,
      VIDEO_PROJECT_REVISIONS_STORE,
    ],
    diagnostic: 'Freeze lane settings project stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 69, to: 70 }],
    fromDatabaseVersion: 97,
    toDatabaseVersion: 98,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Review workspace format 6 stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 70, to: 71 }],
    fromDatabaseVersion: 98,
    toDatabaseVersion: 99,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Review workspace format 7 stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 71, to: 72 }],
    fromDatabaseVersion: 99,
    toDatabaseVersion: 100,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Timeline insertion stores are unavailable.',
  }),
  contractOnlyMigration({
    domainVersions: [{ domainId: 'mediaLibrary', from: 72, to: 73 }],
    fromDatabaseVersion: 100,
    toDatabaseVersion: 101,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    validationStores: [
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
    ],
    diagnostic: 'Review workspace format 8 stores are unavailable.',
  }),
  fontLibraryMigration,
  libraryFoldersMigration,
];

function projectPrototypeAnimationPreferences(value: unknown) {
  if (
    !isPlainRecord(value) ||
    value['format'] !== 'sniptale-animation-catalog' ||
    value['version'] !== 1 ||
    typeof value['packId'] !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,191}$/.test(value['packId']) ||
    typeof value['enabled'] !== 'boolean' ||
    !Array.isArray(value['documents']) ||
    !value['documents'].length ||
    value['documents'].length > 100
  )
    throw new Error('Invalid prototype animation package metadata.');
  const documents: Record<
    string,
    { sourceSha256: string; enabled: boolean; presetPreferences?: unknown }
  > = {};
  for (const document of value['documents']) {
    if (
      !isPlainRecord(document) ||
      typeof document['id'] !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(document['id']) ||
      typeof document['sha256'] !== 'string' ||
      !/^[a-f0-9]{64}$/.test(document['sha256']) ||
      typeof document['enabled'] !== 'boolean' ||
      Object.hasOwn(documents, document['id'])
    )
      throw new Error('Invalid prototype animation preference reference.');
    Object.defineProperty(documents, document['id'], {
      value: {
        sourceSha256: document['sha256'],
        enabled: document['enabled'],
        ...(document['presetPreferences'] === undefined
          ? {}
          : { presetPreferences: document['presetPreferences'] }),
      },
      enumerable: true,
    });
  }
  return {
    format: 'sniptale-visual-preferences',
    version: 1,
    kind: 'animation',
    packId: value['packId'],
    enabled: value['enabled'],
    documents,
  };
}

async function copyAnimationPreferences(transaction: UpgradeTransaction): Promise<void> {
  const source = transaction.objectStore(VIDEO_ANIMATION_PACKAGES_STORE);
  if (!source.openCursor) throw new Error('Animation preference copy is unavailable.');
  const target = transaction.objectStore(VIDEO_VISUAL_PREFERENCES_STORE);
  let cursor = await source.openCursor();
  while (cursor) {
    await target.put(projectPrototypeAnimationPreferences(cursor.value));
    cursor = await cursor.continue();
  }
}

async function estimateVisualPreferenceCopyBytes(
  source?: DatabaseMigrationSource
): Promise<number> {
  if (!source) return 64 * 1024;
  let bytes = 64 * 1024;
  let store;
  try {
    store = source.transaction(VIDEO_ANIMATION_PACKAGES_STORE, 'readonly').store;
  } catch (error) {
    // Earlier sources do not have the package store that migration54 creates.
    if (error instanceof DOMException && error.name === 'NotFoundError') return bytes;
    throw error;
  }
  let cursor = await store.openCursor();
  while (cursor) {
    bytes += new TextEncoder().encode(
      JSON.stringify(projectPrototypeAnimationPreferences(cursor.value))
    ).byteLength;
    cursor = await cursor.continue();
  }
  return bytes;
}

function ensureSnapshotAssetIndex(transaction: UpgradeTransaction, name: string): void {
  const store = transaction.objectStore(name);
  if (store.indexNames?.contains('snapshotAssetId')) return;
  if (!store.createIndex) throw new Error('History snapshot index creation is unavailable.');
  store.createIndex('snapshotAssetId', 'snapshotAssetId');
}

/** Same-version image branch sources require the animation namespace before their shared upgrade steps. */
function ensureAnimationNamespace(db: UpgradeDatabase): void {
  if (db.objectStoreNames.contains(VIDEO_ANIMATION_PACKAGES_STORE)) return;
  const store = db.createObjectStore(VIDEO_ANIMATION_PACKAGES_STORE, { keyPath: 'packId' });
  store.createIndex('enabled', 'enabled');
  store.createIndex('updatedAt', 'updatedAt');
}
