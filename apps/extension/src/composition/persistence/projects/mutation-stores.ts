import type { IDBPTransaction } from 'idb';
import { SCENARIO_CAPTURE_STORES } from '../sync-capture/scenario-snapshot';
import { createScenarioProjectStore } from '../scenario/storage';
import { createVideoWorkspaceStore } from '../review-workspaces/storage';
import {
  RECORDING_TELEMETRY_STORE,
  VIDEO_PROJECT_REVISIONS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_CONNECTION_STORE,
  WEB_SNAPSHOTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import type { initDB } from '../infrastructure/indexed-db/core';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACES_STORE,
  THUMBNAILS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  STORE_NAME,
  VIDEO_PROJECTS_STORE,
  PROJECT_EXPORTS_STORE,
} from '../infrastructure/indexed-db/core';

type ProjectMutationDatabase = Awaited<ReturnType<typeof initDB>>;

export function createProjectMutationStores(
  db: ProjectMutationDatabase,
  options: { checkpointAdmission?: true; reviewSourceAdmission?: boolean } = {}
) {
  const tx = db.transaction(
    [
      ...SCENARIO_CAPTURE_STORES,
      ...(options.checkpointAdmission ? [SYNC_CONNECTION_STORE, WEB_SNAPSHOTS_STORE] : []),
      ...(options.reviewSourceAdmission ? [VIDEO_REVIEW_IDENTITIES_STORE] : []),
      VIDEO_PROJECT_REVISIONS_STORE,
      SYNC_CAPTURE_STORE,
      VIDEO_PROJECTS_STORE,
      PROJECT_EXPORTS_STORE,
      IMAGE_WORKSPACE_IDENTITIES_STORE,
      IMAGE_WORKSPACES_STORE,
      THUMBNAILS_STORE,
      STORE_NAME,
      RECORDING_TELEMETRY_STORE,
      AGGREGATE_PRESENTATIONS_STORE,
      SCENARIO_ASSETS_STORE,
      SCENARIO_PROJECTS_STORE,
      SCENARIO_PROJECT_HISTORY_STORE,
      SCENARIO_PROJECT_UNITS_STORE,
      PROJECT_EXPORT_INPUTS_STORE,
      PROJECT_ASSETS_STORE,
      MEDIA_LIBRARY_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      ASSET_OWNERS_STORE,
      ASSET_REFS_STORE,
      ASSET_OPERATIONS_STORE,
    ],
    'readwrite'
  );
  return {
    ...projectMutationStoreProjection(tx),
    scenarioAssetStore: tx.objectStore(SCENARIO_ASSETS_STORE),
    scenarioProjectStore: createScenarioProjectStore(tx),
    recordingStore: tx.objectStore(STORE_NAME),
    tx,
  };
}

export function createProjectDeletionStores(db: ProjectMutationDatabase) {
  const tx = db.transaction(
    [
      VIDEO_PROJECT_REVISIONS_STORE,
      SYNC_CAPTURE_STORE,
      VIDEO_PROJECTS_STORE,
      IMAGE_WORKSPACE_IDENTITIES_STORE,
      IMAGE_WORKSPACES_STORE,
      THUMBNAILS_STORE,
      SCENARIO_ASSETS_STORE,
      PROJECT_EXPORT_INPUTS_STORE,
      PROJECT_ASSETS_STORE,
      MEDIA_LIBRARY_STORE,
      VIDEO_WORKSPACES_STORE,
      VIDEO_WORKSPACE_HISTORY_STORE,
      VIDEO_WORKSPACE_DRAFTS_STORE,
      AGGREGATE_PRESENTATIONS_STORE,
      ASSET_OWNERS_STORE,
      ASSET_REFS_STORE,
      ASSET_OPERATIONS_STORE,
    ],
    'readwrite'
  );
  return {
    scenarioAssetStore: tx.objectStore(SCENARIO_ASSETS_STORE),
    aggregatePresentationStore: tx.objectStore(AGGREGATE_PRESENTATIONS_STORE),
    ...projectMutationStoreProjection(tx),
    tx,
  };
}

function projectMutationStoreProjection(tx: IDBPTransaction<unknown, string[], 'readwrite'>) {
  return {
    assetOperationStore: tx.objectStore(ASSET_OPERATIONS_STORE),
    assetOwnerStore: tx.objectStore(ASSET_OWNERS_STORE),
    assetRefStore: tx.objectStore(ASSET_REFS_STORE),
    mediaLibraryStore: tx.objectStore(MEDIA_LIBRARY_STORE),
    videoWorkspaceStore: createVideoWorkspaceStore(tx),
    videoDraftStore: tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE),
    projectAssetStore: tx.objectStore(PROJECT_ASSETS_STORE),
    projectStore: tx.objectStore(VIDEO_PROJECTS_STORE),
  };
}
