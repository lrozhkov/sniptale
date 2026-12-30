import '../fake-indexed-db.test-support';
import { readPendingImageCatalogueMigration } from '../image-catalogue-migration';
import { SYNC_QUEUE_SUMMARY_INDEXES } from '../sync-queue-index-migration';
import { expect, it, vi } from 'vitest';
import {
  DB_VERSION,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  VIDEO_ANIMATION_PACKAGES_STORE,
  VIDEO_VISUAL_PREFERENCES_STORE,
  VIDEO_GL_TRANSITION_PRESETS_STORE,
  ASSET_RESIDENCY_STORE,
  SYNC_CAPTURE_STORE,
  VIDEO_PROJECT_REVISIONS_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CONNECTION_STORE,
  SECRET_PROTECTION_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  RECORDING_RECOVERY_BLOCKS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
} from '../core.stores';
import { betaV18Fixture } from '../fixtures/beta-v18';
import { DATABASE_MIGRATIONS } from '../schema-contracts';
import { handleDatabaseUpgrade } from './core';
import {
  REFERENCE_INDEX_STORES,
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
} from '../row-index-contract';

it('adds empty scenario history and DB48 reference indexes before publishing current contracts', async () => {
  const names = new Set<string>(betaV18Fixture.stores);
  const createIndex = vi.fn();
  const put = vi.fn();
  const getAll = vi.fn().mockResolvedValue([]);
  const getAllKeys = vi.fn().mockResolvedValue([]);
  const openCursor = vi.fn().mockResolvedValue(null);
  const openCatalogueCursor = vi.fn().mockResolvedValue(null);
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn(() => ({
      createIndex,
      put,
      clear: vi.fn(),
      delete: vi.fn(),
      getAll,
      getAllKeys,
      openCursor,
      index: vi.fn((name: string) => ({
        getAll: vi.fn().mockResolvedValue([]),
        ...(name === ROW_REFERENCE_INDEX ? { openCursor: openCatalogueCursor } : {}),
      })),
    })),
  };
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: vi.fn((name: string) => {
      names.add(name);
      return { createIndex, put };
    }),
    deleteObjectStore: vi.fn(),
  };
  handleDatabaseUpgrade(db, 18, DB_VERSION, tx);
  expect(db.createObjectStore.mock.calls).toEqual([
    [SCENARIO_PROJECT_HISTORY_STORE, { keyPath: ['projectId', 'revision'] }],
    [SCENARIO_PROJECT_UNITS_STORE, { keyPath: ['projectId', 'unitId', 'revision'] }],
    [RECORDING_RECOVERY_SESSIONS_STORE, { keyPath: 'id' }],
    [RECORDING_RECOVERY_BLOCKS_STORE, { keyPath: ['id', 'index'] }],
    ['voice_input_history', { keyPath: 'id' }],
    [SYNC_CAPTURE_STORE, { keyPath: 'key' }],
    [VIDEO_PROJECT_REVISIONS_STORE, { keyPath: 'projectId' }],
    [SYNC_OUTBOX_STORE, { keyPath: 'key' }],
    [SYNC_CATALOG_CACHE_STORE, { keyPath: 'key' }],
    [SYNC_CONNECTION_STORE, { keyPath: 'key' }],
    [ASSET_RESIDENCY_STORE, { keyPath: 'id' }],
    [SECRET_PROTECTION_STORE, { keyPath: 'key' }],
    ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
    ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
    ['recording_events', { keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'] }],
    [VIDEO_ANIMATION_PACKAGES_STORE, { keyPath: 'packId' }],
    [VIDEO_VISUAL_PREFERENCES_STORE, { keyPath: ['kind', 'packId'] }],
    [VIDEO_GL_TRANSITION_PRESETS_STORE, { keyPath: 'id' }],
    ['editor_vector_library', { keyPath: 'key' }],
    ['image_workspace_identities', { keyPath: 'aggregateId' }],
    ['scenario_project_revisions', { keyPath: 'projectId' }],
    ['video_review_identities', { keyPath: 'key' }],
    [IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' }],
    ['font_library', { keyPath: 'key' }],
    ['library_folders', { keyPath: 'id' }],
    ['library_placements', { keyPath: 'key' }],
    ['library_folder_state', { keyPath: 'key' }],
  ]);
  expect(createIndex.mock.calls).toEqual([
    ['projectId', 'projectId'],
    ['projectId', 'projectId'],
    ['createdAt', 'createdAt'],
    ['id', 'id'],
    ['kind', 'kind'],
    ['rootKey', 'rootKey'],
    ['createdAt', 'createdAt'],
    [
      'syncQueueDue',
      [
        'spaceId',
        'connectionGeneration',
        'profileCreatedAt',
        'authorization.incarnation',
        'nextDueAt',
        'key',
      ],
      { unique: false },
    ],
    ...REFERENCE_INDEX_STORES.map(() => [
      ROW_REFERENCE_INDEX,
      ROW_REFERENCE_FIELD,
      { multiEntry: true },
    ]),
    ['recoveryId', 'recoveryId'],
    ...SYNC_QUEUE_SUMMARY_INDEXES.map(({ indexName, keyPath }) => [
      indexName,
      [...keyPath],
      { unique: false },
    ]),
    ['recordingId', 'recordingId'],
    ['snapshotAssetId', 'snapshotAssetId'],
    ['trajectory', ['recordingId', 'trajectoryId']],
    ['time', ['recordingId', 'trajectoryId', 'startTimeUs', 'sequence']],
    ['kind', 'kind'],
    ['timeBuckets', 'timeBuckets', { multiEntry: true }],
    ['snapshotAssetId', 'snapshotAssetId'],
    ['enabled', 'enabled'],
    ['updatedAt', 'updatedAt'],
    ['updatedAt', 'updatedAt'],
    ['kind', 'kind'],
    ['definitionId', 'definitionId'],
    [ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true }],
    ['recordingSource', ['source.kind', 'source.recordingId']],
    ['projectAssetSource', ['source.kind', 'source.projectAssetId']],
    ['draftExpiry', ['__sniptaleDraftExpiryGroup', 'lifecycle.updatedAt', 'id']],
    ['retentionStorageClass', ['lifecycle.storageClass', 'id']],
    ['retentionStorageClass', ['lifecycle.storageClass', 'id']],
    ['retentionStorageClass', ['lifecycle.storageClass', 'id']],
    ['retentionStorageClass', ['lifecycle.storageClass', 'id']],
    ['formatVersion', 'formatVersion'],
    ['trashedAt', 'lifecycle.trashedAt'],
    ['trashedAt', 'lifecycle.trashedAt'],
    ['trashedAt', 'lifecycle.trashedAt'],
    ['trashedAt', 'project.lifecycle.trashedAt'],
    [ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true }],
    ['nameKey', 'nameKey', { unique: true }],
    ['parentKey', 'parentKey'],
    ['folderId', 'folderId'],
    ['kind', 'kind'],
  ]);
  await readPendingImageCatalogueMigration(tx);
  await vi.waitFor(() => expect(getAllKeys).toHaveBeenCalledExactlyOnceWith(undefined, 128));
  expect(getAll.mock.calls).toEqual([
    [undefined, 128],
    [undefined, 128],
  ]);
  expect(tx.objectStore.mock.calls).toEqual([
    [SYNC_OUTBOX_STORE],
    ...REFERENCE_INDEX_STORES.map((name) => [name]),
    [RECORDING_RECOVERY_SESSIONS_STORE],
    [REFERENCE_INDEX_STORES[0]],
    [SYNC_CAPTURE_STORE],
    [SYNC_OUTBOX_STORE],
    ['recording_cursor_trajectories'],
    ['recordings'],
    ['recording_events'],
    [VIDEO_ANIMATION_PACKAGES_STORE],
    [VIDEO_VISUAL_PREFERENCES_STORE],
    ['media_library'],
    ['media_library'],
    ['video_projects'],
    ['media_library'],
    ['recordings'],
    ['scenario_projects'],
    ['video_workspaces'],
    ['media_library'],
    ['video_projects'],
    ['image_workspaces'],
    ['video_workspaces'],
    ['schema_contracts'],
    ...REFERENCE_INDEX_STORES.slice(1).map((name) => [name]),
    ['video_workspaces'],
    ['video_workspace_history'],
    ['image_workspaces'],
    ['video_workspaces'],
    ['media_library'],
    ['image_workspaces'],
    [IMAGE_WORKSPACE_SUMMARIES_STORE],
    ['media_library'],
  ]);
  expect(openCatalogueCursor).toHaveBeenCalledWith(
    IDBKeyRange.bound('media:', 'media;', false, true)
  );
  expect(openCursor.mock.calls).toEqual(
    REFERENCE_INDEX_STORES.map(() => []).concat([[], [], [], []])
  );
  expect(put).toHaveBeenCalledWith({ domainId: 'scenarioProjects', schemaVersion: 16 });
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  expect(tx.abort).not.toHaveBeenCalled();
});

it('aborts interruption without reading or rewriting existing project rows', async () => {
  const tx = { abort: vi.fn(), objectStore: vi.fn() };
  const db = {
    objectStoreNames: { contains: () => false },
    createObjectStore: vi.fn(() => {
      throw new Error('Interrupted scenario store creation');
    }),
    deleteObjectStore: vi.fn(),
  };
  expect(() => handleDatabaseUpgrade(db, 18, DB_VERSION, tx)).toThrow('Interrupted');
  expect(tx.abort).toHaveBeenCalledOnce();
  expect(tx.objectStore).not.toHaveBeenCalled();
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  const descriptor = DATABASE_MIGRATIONS.find((item) => item.fromDatabaseVersion === 18)!;
  expect(descriptor).toMatchObject({
    toDatabaseVersion: 19,
    risk: 'additive',
    backupCoverage: 'none',
    stores: [SCENARIO_PROJECT_HISTORY_STORE],
    domainVersions: [{ domainId: 'scenarioProjects', from: 4, to: 5 }],
  });
  expect(() => descriptor.validate(db, tx)).toThrow('history store');
  await expect(descriptor.estimateAdditionalBytes()).resolves.toBe(65536);
});
