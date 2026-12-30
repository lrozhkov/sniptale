import '../../../composition/persistence/infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { beforeEach, expect, it, vi } from 'vitest';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import { createHarness } from '../../../composition/persistence/assets/opfs-store.test-support';
import { withIndexedRowProjections } from '../../../composition/persistence/infrastructure/indexed-db/indexed-row-projections';
import { handleDatabaseUpgrade } from '../../../composition/persistence/infrastructure/indexed-db/upgrade/core';
import {
  DB_VERSION,
  ASSET_REFS_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_PROJECTS_STORE,
} from '../../../composition/persistence/infrastructure/indexed-db/core.stores';
import { installPersistenceLockManagerForTests } from '../../../composition/persistence/infrastructure/mutation-barrier';
import {
  applyFolderCommand,
  readLibraryFolders,
} from '../../../composition/persistence/library-folders/commands';
import { parseScenarioExportEntry } from '../../../composition/persistence/scenario/read-guards';
import { indexFolders } from '../../../features/media-hub/folders/model';
import { createGuideProject } from '../../../features/scenario/project/public';
import { assertMetadataJson } from './codec';
import type { ArchiveLibraryFolders, MediaHubBackupRootInventoryItem } from './contracts';
import { buildMediaHubBackupExportPlanV6, exportMediaHubBackupV6 } from './export';
import { importMediaHubBackup, resumeMediaHubBackupImport } from './public';
import { encodePortableScenarioProjectEntry } from './root-codecs/projects';

let database: IDBPDatabase;
vi.mock('../../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: async () => database,
}));
vi.mock('../../../composition/persistence/asset-publication-recovery', () => ({
  recoverAssetPublications: vi.fn(),
}));
vi.mock('../../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: vi.fn() }));

const mocks = vi.hoisted(() => ({
  abortSession: vi.fn(),
  beginRoot: vi.fn(),
  openReader: vi.fn(),
  readSession: vi.fn(),
  stage: vi.fn(),
  verify: vi.fn(),
}));

vi.mock('../../../composition/archive-transfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/archive-transfer')>()),
  openArchiveReader: mocks.openReader,
}));
vi.mock('../../../composition/persistence/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/assets')>()),
  abortArchiveRestoreSession: mocks.abortSession,
  beginArchiveRestoreRoot: mocks.beginRoot,
  readArchiveRestoreSession: mocks.readSession,
}));
vi.mock('./restore-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./restore-session')>()),
  verifyMediaHubRestoreResume: mocks.verify,
}));
vi.mock('./staging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./staging')>()),
  stageArchiveRootObjects: mocks.stage,
}));

import type { ArchiveRestoreSession } from '../../../composition/persistence/assets';
import { restoreMediaHubBackupV6 } from './restore';

const catalogPath = '_sniptale/catalog/media-000001.ndjson';
const descriptor = {
  mediaSubtype: 'library-item' as const,
  metadataPath: '_sniptale/metadata/media/declared.json',
  objectCount: 0,
  rootId: 'declared',
  rootKind: 'media' as const,
  totalBytes: 0,
};

function session(strategy: 'replace' | 'skip'): ArchiveRestoreSession {
  return {
    archiveFingerprint: 'a'.repeat(64),
    childIdMap: {},
    committedRoots: [],
    conflictedRoots: [],
    createdAt: 1,
    currentRoot: null,
    kind: 'archive-restore-session',
    operationId: 'restore-identity',
    rootIdMap: {},
    skippedRoots: [],
    status: 'pending',
    strategy,
    updatedAt: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.abortSession.mockResolvedValue(undefined);
  mocks.openReader.mockResolvedValue({
    close: vi.fn(),
    entry: (path: string) => {
      if (path === catalogPath) {
        return { text: async () => `${JSON.stringify(descriptor)}\n` };
      }
      if (path === descriptor.metadataPath) {
        return {
          text: async () =>
            JSON.stringify({
              descriptor,
              metadata: {
                entry: { id: 'other', source: { kind: 'screenshot' }, tags: [] },
                originalObjectId: 'unused',
              },
              objects: [],
            }),
        };
      }
      return undefined;
    },
  });
});

it.each(['skip', 'replace'] as const)(
  'revalidates descriptor identity before %s publication authority',
  async (strategy) => {
    const activeSession = session(strategy);
    mocks.verify.mockResolvedValue({
      inspection: { manifest: { catalogs: [{ path: catalogPath, rootKind: 'media' }] } },
      session: activeSession,
    });
    mocks.beginRoot.mockResolvedValue({
      ...activeSession,
      currentRoot: 'media:library-item:declared',
    });
    mocks.readSession.mockResolvedValue(activeSession);
    const publisher = {
      checkpointSkipIfExisting: vi.fn(),
      profile: 'media:library-item',
      publish: vi.fn(),
    };

    await expect(
      restoreMediaHubBackupV6({
        file: new Blob(),
        operationId: activeSession.operationId,
        publishers: [publisher],
      })
    ).rejects.toThrow('metadata identity does not match its descriptor');

    expect(publisher.checkpointSkipIfExisting).not.toHaveBeenCalled();
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(mocks.stage).not.toHaveBeenCalled();
  }
);

function scenarioRoot(id: string): MediaHubBackupRootInventoryItem {
  const filename = id + '.html';
  const blob = new Blob(['saved HTML for ' + id], { type: 'text/html' });
  const objectId = 'body-' + id;
  const metadata = {
    entry: encodePortableScenarioProjectEntry({
      id,
      project: createGuideProject('Guide ' + id, id, 1),
      createdAt: 1,
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    }),
    assets: [],
    exportThumbnails: [],
    stepDocuments: [],
    exports: [
      {
        id: 'export-' + id,
        projectId: id,
        format: 'html',
        filename,
        size: blob.size,
        createdAt: 1,
        html: { mode: 'guide', objectId },
      },
    ],
  };
  assertMetadataJson(metadata);
  return {
    descriptor: {
      rootId: id,
      rootKind: 'scenario-project',
      objectCount: 1,
      totalBytes: blob.size,
      metadataPath: '_sniptale/metadata/scenario-projects/' + id + '.json',
    },
    load: async () => ({
      metadata,
      objects: [
        {
          blob,
          ref: {
            objectId,
            filename,
            size: blob.size,
            mimeType: blob.type,
            path: 'Scenarios/' + filename,
          },
        },
      ],
    }),
    summary: {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 0,
      webSnapshotCount: 0,
    },
  };
}

async function twoGuides(includeFolders = true) {
  const ids = ['first', 'second'];
  const libraryFolders: ArchiveLibraryFolders = {
    version: 1,
    scope: 'all',
    folders: [
      { tree: 'files', id: 'downloads', parentId: null, name: 'Downloads' },
      { tree: 'projects', id: 'manuals', parentId: null, name: 'Manuals' },
    ],
    placements: ids.flatMap((id) => [
      { item: { kind: 'scenario-project' as const, id }, folderId: 'manuals' },
      {
        item: { kind: 'scenario-export' as const, id: 'export-' + id, projectId: id },
        folderId: 'downloads',
      },
    ]),
  };
  const plan = buildMediaHubBackupExportPlanV6({
    layout: 'library-folders-v3',
    ...(includeFolders ? { libraryFolders } : {}),
    roots: ids.map(scenarioRoot),
    privacy: { includeSourceMetadata: true, includeTelemetry: false, includeWebSnapshots: false },
  });
  const output = createArchiveMemorySink();
  await exportMediaHubBackupV6({ plan, sink: output.sink });
  return output.blob();
}

it('resumes folder mapping after partial restore', async () => {
  const archive = await vi.importActual<typeof import('../../../composition/archive-transfer')>(
    '../../../composition/archive-transfer'
  );
  const assets = await vi.importActual<typeof import('../../../composition/persistence/assets')>(
    '../../../composition/persistence/assets'
  );
  const staging = await vi.importActual<typeof import('./staging')>('./staging');
  const sessions = await vi.importActual<typeof import('./restore-session')>('./restore-session');
  mocks.openReader.mockImplementation(archive.openArchiveReader);
  mocks.verify.mockImplementation(sessions.verifyMediaHubRestoreResume);
  mocks.beginRoot.mockImplementation(assets.beginArchiveRestoreRoot);
  mocks.readSession.mockImplementation(assets.readArchiveRestoreSession);
  mocks.stage.mockImplementation(staging.stageArchiveRootObjects);
  const name = 'archive-folder-resume-' + crypto.randomUUID();
  database = withIndexedRowProjections(
    await openDB(name, DB_VERSION, { upgrade: handleDatabaseUpgrade })
  );
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  const harness = createHarness();
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: harness.options.getOriginRoot,
      estimate: async () => ({ usage: 0, quota: 1_000_000_000 }),
    },
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        callback: (lock: object) => Promise<unknown>
      ) => callback({}),
    },
  });
  try {
    const file = await twoGuides();
    await expect(importMediaHubBackup(file, 'skip')).resolves.toMatchObject({
      imported: 2,
      skipped: 0,
    });
    const initial = await readLibraryFolders();
    expect(initial.placements).toHaveLength(4);
    await expect(importMediaHubBackup(file, 'skip')).resolves.toMatchObject({
      imported: 0,
      skipped: 2,
    });
    const skipped = await readLibraryFolders();
    expect(skipped.folders).toEqual(initial.folders);
    expect(skipped.placements).toEqual(initial.placements);
    await expect(importMediaHubBackup(await twoGuides(false), 'replace')).resolves.toMatchObject({
      imported: 2,
      skipped: 0,
    });
    const legacy = indexFolders(await readLibraryFolders());
    for (const { item, folderId } of initial.placements)
      expect(legacy.location(item)).toBe(folderId);
    const controller = new AbortController();
    let operationId = '';
    await expect(
      importMediaHubBackup(file, 'duplicate', {
        signal: controller.signal,
        onSessionCreated(id) {
          operationId = id;
        },
        onProgress(progress) {
          if (progress.rootsComplete === 1) controller.abort();
        },
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    const paused = await assets.readArchiveRestoreSession(operationId);
    if (!paused) throw new Error('Missing suspended restore.');
    expect(paused.status).toBe('pending');
    expect(paused.committedRoots).toEqual(['scenario-project:first']);
    const first = paused.rootIdMap['scenario-project:first']!;
    expect(first).not.toBe('first');
    const afterFirst = await readLibraryFolders();
    expect(afterFirst.folders).toHaveLength(skipped.folders.length + 2);
    expect(afterFirst.placements).toHaveLength(6);
    await applyFolderCommand({
      type: 'place',
      folderId: null,
      items: [{ kind: 'scenario-project', id: first }],
      commandId: 'newer-move',
      expectedRevision: afterFirst.revision,
    });
    await expect(resumeMediaHubBackupImport({ operationId, file })).resolves.toMatchObject({
      imported: 2,
      skipped: 0,
    });
    const completed = await assets.readArchiveRestoreSession(operationId);
    if (!completed) throw new Error('Missing completed restore.');
    expect(completed.status).toBe('completed');
    expect(completed.rootIdMap['scenario-project:first']).toBe(first);
    expect(completed.childIdMap).toMatchObject(paused.childIdMap);
    const snapshot = await readLibraryFolders();
    expect(snapshot.folders).toEqual(afterFirst.folders);
    expect(await database.count(SCENARIO_PROJECTS_STORE)).toBe(4);
    expect(await database.count(SCENARIO_EXPORTS_STORE)).toBe(4);
    const index = indexFolders(snapshot);
    for (const id of ['first', 'second']) {
      const projectId = completed.rootIdMap['scenario-project:' + id]!;
      const key = 'scenario-export:' + JSON.stringify([id, 'export-' + id]);
      const exportId = completed.childIdMap[key]!;
      expect(exportId).not.toBe('export-' + id);
      expect(index.location({ kind: 'scenario-project', id: projectId })).toBe(
        id === 'first' ? null : paused.childIdMap['library-folder:manuals']
      );
      expect(index.location({ kind: 'scenario-export', id: exportId, projectId })).toBe(
        paused.childIdMap['library-folder:downloads']
      );
      const child = parseScenarioExportEntry(await database.get(SCENARIO_EXPORTS_STORE, exportId));
      if (!child?.html) throw new Error('Missing saved HTML.');
      expect(child.projectId).toBe(projectId);
      const ref = assets.parseAssetRef(await database.get(ASSET_REFS_STORE, child.html.assetId));
      if (!ref) throw new Error('Missing saved HTML bytes.');
      expect(await (await assets.readAssetFile(ref, child.filename)).text()).toBe(
        'saved HTML for ' + id
      );
    }
  } finally {
    database.close();
    await deleteDB(name);
    installPersistenceLockManagerForTests(null);
    vi.unstubAllGlobals();
  }
});
