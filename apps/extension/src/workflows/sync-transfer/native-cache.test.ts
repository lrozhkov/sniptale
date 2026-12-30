// @vitest-environment node
import '../../composition/persistence/infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHarness } from '../../composition/persistence/assets/opfs-store.test-support';
import {
  ASSET_ROOT_DIRECTORY_NAME,
  listAssetObjectIds,
  listReadyJournals,
  readAssetFile,
} from '../../composition/persistence/assets/opfs-store';
import { parseRecordingEntry } from '../../composition/persistence/recordings/index.guards';
import { parseRecordingTelemetryEntry } from '../../composition/persistence/recordings/telemetry.guards';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { initDB } from '../../composition/persistence/infrastructure/indexed-db/core';
import { DB_VERSION } from '../../composition/persistence/infrastructure/indexed-db/core.stores';
import { withIndexedRowProjections } from '../../composition/persistence/infrastructure/indexed-db/indexed-row-projections';
import { handleDatabaseUpgrade } from '../../composition/persistence/infrastructure/indexed-db/upgrade/core';
import {
  parseMediaLibraryEntry,
  parseMediaThumbnailEntry,
} from '../../composition/persistence/media-library/read-guards';
import { parseProjectExportEntry } from '../../composition/persistence/projects/read-guards';
import { parseAggregatePresentationEntry } from '../../composition/persistence/aggregate-presentations/parser';
import { createGuideProject, createGuideStep } from '../../features/scenario/project/factories';
import { createScenarioProjectEntry } from '../../composition/persistence/scenario/projects/entry';
import { detachScenarioHistory } from '../../composition/persistence/sync-capture/scenario-history';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import { parseSyncCaptureRecord } from '../../composition/persistence/sync-capture/guards';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import { readArchiveRootObjectSource } from '../media-hub-backup/v6/object-source.test-support';
import { encodeCapturedScenarioRoot } from './captured-scenario';
import { parsePortableVideoProjectMetadata } from '../media-hub-backup/v6/root-codecs/projects';
import { scanSyncCatalog } from './catalog';
import { readLocalOnlyCatalog } from './catalog-view';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import { completeSyncLocalOnly } from '../../composition/persistence/remote-connection/local-only';
import { buildProjectExportMediaEntry } from '../../composition/persistence/media-library/entry-mapping';
import { createProjectExportEntry } from '../../composition/persistence/projects/index.test-support';
import { receiveSelectedCatalogRoot } from './incoming-selected';
import { prepareCatalogReplica } from './incoming';
import { recoverStandaloneAssetPublications } from '../../composition/persistence/assets/recovery';
import { syncReplicaPublicationAdapter } from '../../composition/persistence/sync-capture/replica-publication';
import { loadCatalogReplicaAdmission } from '../../composition/persistence/sync-capture/catalog-admission';
import {
  attempt,
  mediaEnvelope,
  object,
  projectEnvelope,
  recordingSource,
  recordingProjectEnvelope,
} from './incoming.test-support';
import { readNativeCacheRootStatus } from './native-cache';
import { repairNativeEditingRoot } from './native-repair';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { createSyncAttempt, hashSyncText, parseSyncAttemptText } from './wire-record';

vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: vi.fn(),
  capturePreparedDatabase: () => db,
}));

const binding = {
  provider: 'webdav' as const,
  rootUrl: 'https://dav.example.test/workspace/',
  accountId: 'owner',
  spaceId: 'space',
  connectionGeneration: 3,
  profileCreatedAt: 1,
};
const authorization = { incarnation: '22222222-2222-4222-8222-222222222222', revision: 1 };
const root = { rootKind: 'video-project' as const, rootId: 'project' };
let db: IDBPDatabase;

beforeEach(async () => {
  const harness = createHarness();
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: harness.options.getOriginRoot,
      estimate: async () => ({ quota: 2 ** 30, usage: 0 }),
    },
    locks: {
      request: async (_name: string, _options: unknown, operation: (lock: object) => unknown) =>
        operation({}),
    },
  });
  const name = `received-project-repair-${crypto.randomUUID()}`;
  db = withIndexedRowProjections(
    await openDB(name, DB_VERSION, { upgrade: handleDatabaseUpgrade })
  );
  vi.mocked(initDB).mockResolvedValue(db);
  await db.put('sync_capture', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    spaceId: binding.spaceId,
    connectionGeneration: binding.connectionGeneration,
    createdAt: binding.profileCreatedAt,
  });
  await db.put('sync_connection', {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding,
    identity: authorization,
    phase: 'active',
    credentialId: '33333333-3333-4333-8333-333333333333',
    updateNonce: null,
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.mocked(initDB).mockReset();
  db.close();
  await deleteDB(db.name);
});

// Equal sizes and MIME types ensure neither the original nor another thumbnail can stand
// in for the damaged export thumbnail without matching its exact logical digest.
const contents = new Map([
  ['original', '\0\0\0'],
  ['private', 'raw'],
  ['export', 'exp'],
  ['export-thumb', 'img'],
  ['project-thumb', 'prj'],
  ['presentation', 'thm'],
  ['preview', 'prv'],
]);

async function projectRecord() {
  const envelope = projectEnvelope();
  const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
  const thumbnail = { createdAt: 1, updatedAt: 1, width: 10, height: 10 };
  const objects = [
    ...envelope.objects,
    ...['export-thumb', 'project-thumb', 'presentation', 'preview'].map((id) =>
      object(id, `${id}.png`)
    ),
  ];
  const project = await attempt(
    parseRootEnvelope({
      descriptor: {
        ...envelope.descriptor,
        objectCount: objects.length,
        totalBytes: objects.length * 3,
      },
      metadata: {
        ...metadata,
        projectExports: [
          {
            ...metadata.projectExports[0]!,
            thumbnail: { ...thumbnail, objectId: 'export-thumb' },
          },
        ],
        thumbnail: { ...thumbnail, objectId: 'project-thumb' },
        presentation: {
          entry: {
            aggregateId: root.rootId,
            aggregateKind: root.rootKind,
            presentationRevision: 40,
            updatedAt: 1,
          },
          thumbnailObjectId: 'presentation',
          previewObjectId: 'preview',
        },
      },
      objects,
    }),
    'project-op',
    2
  );
  return withContentDigests(project, contents);
}

function withContentDigests(
  record: Awaited<ReturnType<typeof attempt>>,
  files: ReadonlyMap<string, string>
) {
  const operationText = JSON.stringify({
    ...record.operation,
    objects: record.operation.objects.map(({ objectId }) => ({
      objectId,
      sha256: hashSyncText(files.get(objectId)!),
    })),
  });
  return createSyncAttempt(operationText, record.attemptId);
}

async function receiveProject() {
  const media = await attempt(mediaEnvelope().envelope, 'media-op');
  const project = await projectRecord();
  return receiveRoot(root, 'project-op', project, [
    await createSyncAttempt(media.operationText, media.attemptId),
  ]);
}

async function receiveImage(kind: 'screenshot' | 'stored-asset') {
  const { entry, envelope } = mediaEnvelope();
  const image = { rootKind: 'media' as const, rootId: 'image' };
  const objects = ['original', 'presentation', 'preview'].map((id) => object(id, `${id}.png`));
  const record = await attempt(
    parseRootEnvelope({
      descriptor: { ...envelope.descriptor, rootId: image.rootId, objectCount: 3, totalBytes: 9 },
      metadata: {
        entry: { ...entry, id: image.rootId, source: { kind }, workspaceRevision: 7 },
        originalObjectId: 'original',
        presentation: {
          entry: {
            aggregateId: image.rootId,
            aggregateKind: 'image',
            presentationRevision: 7,
            updatedAt: 1,
          },
          thumbnailObjectId: 'presentation',
          previewObjectId: 'preview',
        },
      },
      objects,
    }),
    'image-op'
  );
  return receiveRoot(image, 'image-op', await withContentDigests(record, contents));
}

type PhysicalRecord = Awaited<ReturnType<typeof createSyncAttempt>>;

async function receiveRoot(
  root: { rootKind: 'video-project' | 'media' | 'scenario-project'; rootId: string },
  operationId: string,
  selected: PhysicalRecord,
  dependencies: PhysicalRecord[] = [],
  files: ReadonlyMap<string, string | Blob> = contents
) {
  const bodies = new Map<string, Blob>();
  const signal = new AbortController().signal;
  for (const physical of [...dependencies, selected]) {
    bodies.set(physical.recordKey, new Blob([physical.recordText]));
    for (const item of physical.objects)
      bodies.set(item.remoteKey, new Blob([files.get(item.objectId)!]));
  }
  const keyOf = (id: string) => selected.objects.find((item) => item.objectId === id)!.remoteKey;
  const bodyFor = (key: string) => {
    const body = bodies.get(key);
    if (!body) throw new SyncRemoteError('missing');
    return body;
  };
  const read = vi.fn<SyncRemoteStore['read']>(async (key) => bodyFor(key).stream());
  const write = vi.fn<SyncRemoteStore['write']>(async (key, body) => {
    expect(bodies.has(key)).toBe(false);
    bodies.set(key, body);
  });
  const remote: SyncRemoteStore = {
    read,
    write,
    stat: async (key) => ({ size: bodyFor(key).size }),
    list: async (prefix) => ({
      objects: [...bodies]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, blob]) => ({ key, size: blob.size })),
      prefixes: [],
      nextCursor: null,
    }),
  };
  const refreshCatalog = () => scanSyncCatalog(remote, binding.spaceId, signal);
  const catalog = await refreshCatalog();
  const operation = catalog.operations.get(operationId)!;
  await receiveSelectedCatalogRoot({
    selection: { ...root, operationId, sourceDigest: hashSyncText(operation.operationText) },
    scope: binding,
    authorization,
    remote,
    catalog,
    signal,
  });
  if (root.rootKind === 'video-project')
    expect(read.mock.calls.map(([key]) => key)).not.toContain(keyOf('export'));
  expect(await db.count('sync_outbox')).toBe(0);
  expect(await db.getAllFromIndex('sync_capture', 'kind', 'sync-operation')).toEqual([]);
  const status = await readNativeCacheRootStatus(root);
  expect(status.repair).toEqual({ operationId, expected: authorization });
  const repair = async (beforeWrite?: () => Promise<void>) =>
    repairNativeEditingRoot({
      ...status.repair!,
      root,
      binding,
      authorization,
      remote,
      catalog: await refreshCatalog(),
      refreshCatalog,
      assertCurrent: async (verifyWorkspace) => {
        if (verifyWorkspace) await beforeWrite?.();
      },
      signal,
    });
  const damage = (id: string) => bodies.set(keyOf(id), new Blob(['bad']));
  return { bodies, damage, keyOf, operation, repair, read, write, refreshCatalog, remote, signal };
}

it.each(['screenshot', 'stored-asset'] as const)(
  'restores a received %s original and its distinct thumbnail without outgoing pins',
  async (kind) => {
    const f = await receiveImage(kind);
    const presentation = parseAggregatePresentationEntry(
      await db.get('aggregate_presentations', ['image', 'image'])
    );
    expect(await presentation?.thumbnailBlob.text()).toBe('thm');
    expect(await presentation?.previewBlob?.text()).toBe('prv');
    const media = parseMediaLibraryEntry(await db.get('media_library', 'image'));
    expect(media?.source.kind).toBe(kind);
    expect(media?.workspaceRevision).toBe(presentation?.presentationRevision);
    if (kind === 'screenshot') expect(await media?.blob?.text()).toBe(contents.get('original'));
    if (media?.source.kind === 'stored-asset')
      expect(await db.get('asset_refs', media.source.assetId)).toMatchObject({
        sha256: hashSyncText(contents.get('original')!),
      });
    f.bodies.delete(f.keyOf('original'));
    f.bodies.delete(f.keyOf('presentation'));
    await expect(f.repair()).resolves.toEqual({
      checked: 3,
      restored: 2,
      unavailable: 0,
      firstUnavailable: null,
    });
    expect(f.write).toHaveBeenCalledTimes(3);
    const published = await parseSyncAttemptText(await f.write.mock.calls[2]![1].text());
    expect(published.operation).toEqual(f.operation.operation);
    for (const { objectId, remoteKey } of published.objects) {
      if (objectId === 'preview') expect(remoteKey).toBe(f.keyOf(objectId));
      else {
        expect(remoteKey).not.toBe(f.keyOf(objectId));
        expect(f.read.mock.calls.map(([key]) => key)).toContain(remoteKey);
      }
      expect(await f.bodies.get(remoteKey)?.text()).toBe(contents.get(objectId));
    }
    await expect(f.repair()).resolves.toMatchObject({ restored: 0, unavailable: 0 });
    expect(f.write).toHaveBeenCalledTimes(3);
  }
);

it('never substitutes the preview for a missing screenshot original and retries with the original', async () => {
  const f = await receiveImage('screenshot');
  const media = parseMediaLibraryEntry(await db.get('media_library', 'image'));
  const presentation = parseAggregatePresentationEntry(
    await db.get('aggregate_presentations', ['image', 'image'])
  );
  if (!media?.blob || !presentation?.previewBlob) throw new Error('Expected the received image.');
  f.damage('original');
  f.damage('presentation');
  await db.put('media_library', { ...media, blob: presentation.previewBlob });
  await db.put('aggregate_presentations', { ...presentation, previewBlob: media.blob });
  await expect(f.repair()).resolves.toMatchObject({
    restored: 0,
    unavailable: 1,
    firstUnavailable: 1,
  });
  expect(f.write).not.toHaveBeenCalled();
  await db.put('media_library', media);
  await db.put('aggregate_presentations', presentation);
  await expect(f.repair()).resolves.toMatchObject({ restored: 2, unavailable: 0 });
});

it('keeps the profile when a received screenshot without a recovery copy is swapped for its preview', async () => {
  const f = await receiveImage('screenshot');
  const media = parseMediaLibraryEntry(await db.get('media_library', 'image'));
  const presentation = parseAggregatePresentationEntry(
    await db.get('aggregate_presentations', ['image', 'image'])
  );
  if (!media?.blob || !presentation?.previewBlob) throw new Error('Expected the received image.');
  expect(presentation.previewBlob.size).toBe(media.blob.size);
  expect(presentation.previewBlob.type).toBe(media.blob.type);
  expect(await db.count('asset_refs')).toBe(0);
  expect(await db.getAll('asset_residency')).not.toContainEqual(
    expect.objectContaining({ kind: 'copy' })
  );

  const manifestKey = f.operation.attempts[0]!.recordKey;
  const body = f.bodies.get(manifestKey)!;
  await db.put('sync_catalog_cache', {
    version: 1,
    key: 'active',
    spaceId: binding.spaceId,
    profileCreatedAt: binding.profileCreatedAt,
    connectionGeneration: binding.connectionGeneration,
    manifests: [{ manifestKey, text: await body.text(), size: body.size }],
  });
  const selected = await readLocalOnlyCatalog();
  if (!selected) throw new Error('Expected the current checked catalog.');
  const paused = {
    ...(await loadSyncConnection()),
    phase: 'paused',
    identity: { ...authorization, revision: 2 },
  };
  await db.put('sync_connection', paused);
  const retire = () => completeSyncLocalOnly(paused, selected.snapshotDigest, readLocalOnlyCatalog);
  const before = await db.getAll('sync_capture');
  await db.put('media_library', { ...media, blob: presentation.previewBlob });
  await expect(retire()).rejects.toMatchObject({ code: 'missing-bytes' });
  expect(await db.getAll('sync_capture')).toEqual(before);
  expect(await db.get('sync_connection', 'connection')).toEqual(paused);
  expect(await readLocalOnlyCatalog()).toEqual(selected);

  await db.put('media_library', media);
  await retire();
  expect(await db.count('sync_connection')).toBe(0);
  expect(await db.count('sync_catalog_cache')).toBe(0);
  expect(await parseMediaLibraryEntry(await db.get('media_library', 'image'))?.blob?.text()).toBe(
    contents.get('original')
  );
});

async function recordingReplica() {
  const { envelope, objects, root, cursor, events, recordingId, vector } = recordingSource();
  const operationId = 'recording-op';
  const record = await createSyncAttempt(
    JSON.stringify({
      format: 'sniptale-sync-operation',
      version: 2,
      spaceId: 'space',
      operationId,
      ...root,
      kind: 'edit',
      parents: [],
      dependencies: [],
      envelope,
      objects,
    }),
    '00000000-0000-0000-0000-000000000003'
  );
  const files = new Map<string, Blob | string>([
    ['video', 'rec'],
    ['cursor', cursor],
    ['events', events],
  ]);
  const receive = () => receiveRoot(root, operationId, record, [], files);
  return { recordingId, root, envelope, record, vector, files, receive, cursor, events };
}

it('receives both recording streams after refusing corrupt events and repairs their exact bytes', async () => {
  const { recordingId, vector, files, receive, cursor, events } = await recordingReplica();
  files.set('events', new Blob([new Uint8Array(events.size)]));
  await expect(receive()).rejects.toThrow('Root object checksum does not match');
  expect(await listAssetObjectIds()).toEqual([]);
  expect(await db.count('recording_telemetry')).toBe(0);
  expect(await db.count('sync_capture')).toBe(1);
  files.set('events', events);
  const f = await receive();
  const telemetry = parseRecordingTelemetryEntry(await db.get('recording_telemetry', recordingId));
  const video = parseRecordingEntry(await db.get('recordings', recordingId));
  if (!video) throw new Error('Missing local recording.');
  expect(await db.get('asset_refs', video.assetId)).toMatchObject({ sha256: hashSyncText('rec') });
  const saved = await db.getAll('sync_capture');
  for (const [id, source, snapshot, digest] of [
    ['cursor', cursor, telemetry?.cursorTrajectorySnapshot, vector.streamSha256],
    ['events', events, telemetry?.recordingEventsSnapshot, eventsFixture.descriptor.streamSha256],
  ] as const) {
    if (!snapshot) throw new Error('Missing recording snapshot.');
    expect(snapshot.ref.sha256).toBe(digest);
    expect(await db.get('asset_refs', snapshot.ref.assetId)).toEqual(snapshot.ref);
    const restored = await readAssetFile(snapshot.ref, id);
    expect(await restored.arrayBuffer()).toEqual(await source.arrayBuffer());
    f.bodies.delete(f.keyOf(id));
  }
  await expect(f.repair()).resolves.toMatchObject({ checked: 3, restored: 2, unavailable: 0 });
  const published = await parseSyncAttemptText(await f.write.mock.calls[2]![1].text());
  for (const { objectId, remoteKey } of published.objects) {
    if (objectId === 'video') continue;
    const source = objectId === 'cursor' ? cursor : events;
    expect(await f.bodies.get(remoteKey)?.arrayBuffer()).toEqual(await source.arrayBuffer());
  }
  await receive();
  expect(await db.getAll('sync_capture')).toEqual(saved);
  expect(await db.count('asset_refs')).toBe(3);
});

async function linkLibraryVideoProject(
  f: Awaited<ReturnType<typeof receiveRoot>>,
  beforeReceive?: () => Promise<void>
) {
  const { rootId: mediaId, operationId: basis } = f.operation.operation;
  const operationId = 'uses-recording';
  const operationText = JSON.stringify({
    ...f.operation.operation,
    ...root,
    version: 1,
    operationId,
    dependencies: [{ mediaId, basis: [basis] }],
    envelope: recordingProjectEnvelope(mediaId),
    objects: [],
  });
  const project = await createSyncAttempt(operationText, crypto.randomUUID());
  f.bodies.set(project.recordKey, new Blob([project.recordText]));
  const selection = { ...root, operationId, sourceDigest: hashSyncText(operationText) };
  const catalog = await f.refreshCatalog();
  await beforeReceive?.();
  await receiveSelectedCatalogRoot({
    remote: f.remote,
    catalog,
    scope: binding,
    authorization,
    selection,
    signal: f.signal,
  });
  expect(await db.get('video_projects', root.rootId)).toMatchObject({ id: root.rootId });
  return selection;
}

async function standaloneVideoExport() {
  const native = createProjectExportEntry({
    id: 'saved',
    projectId: 'absent-parent',
    duration: 10,
    size: 3,
  });
  const { assetId: _asset, ...projectExport } = native;
  const entry = { ...buildProjectExportMediaEntry(native), workspaceRevision: 0 };
  const media = { rootKind: 'media' as const, rootId: entry.id };
  const envelope = parseRootEnvelope({
    descriptor: {
      ...media,
      mediaSubtype: 'library-item',
      metadataPath: 'Metadata/root.json',
      objectCount: 1,
      totalBytes: entry.size,
    },
    metadata: { entry, projectExport, originalObjectId: 'original' },
    objects: [{ ...object('original', entry.filename), mimeType: entry.mimeType }],
  });
  const initial = await attempt(envelope, 'saved-video');
  const record = await createSyncAttempt(initial.operationText, initial.attemptId);
  const f = await receiveRoot(media, initial.operation.operationId, record);
  return { f, entry, media, projectExport, record, envelope };
}

it.each(['owner', 'media', 'delete and restore', 'rename'])(
  'checks the lifetime of an independent export under a linked project on replay and retry: %s',
  async (change) => {
    const { f, entry, media, projectExport, record, envelope } = await standaloneVideoExport();
    const original = f.operation.operation;
    const recreate = change === 'delete and restore';
    const rename = change === 'rename';
    const operationId = 'export-successor';
    const filename = rename ? 'renamed.webm' : entry.filename;
    const { mimeType: _implicit, ...legacy } = projectExport;
    const metadata = {
      entry: { ...entry, filename, createdAt: change === 'media' ? 400 : entry.createdAt },
      projectExport: {
        ...(rename ? legacy : projectExport),
        filename,
        createdAt: change === 'owner' ? 400 : projectExport.createdAt,
      },
      originalObjectId: 'original',
    };
    const operationText = JSON.stringify({
      ...original,
      kind: recreate ? 'restore' : 'edit',
      operationId,
      parents: [recreate ? 'removed' : original.operationId],
      envelope: parseRootEnvelope({
        ...envelope,
        metadata,
        objects: [{ ...object('original', filename), mimeType: entry.mimeType }],
      }),
    });
    const successor = await createSyncAttempt(
      operationText,
      crypto.randomUUID(),
      rename ? undefined : record.objects
    );
    if (rename)
      f.bodies.set(successor.objects[0]!.remoteKey, new Blob([contents.get('original')!]));
    const input = {
      remote: f.remote,
      signal: f.signal,
      residentOnly: true as const,
      binaryAdmission: 'resident' as const,
    };
    const admission = { scope: binding, authorization, ...media, dependencyMediaIds: [] };
    await linkLibraryVideoProject(f, async () => {
      if (recreate) {
        const removal = await createSyncAttempt(
          JSON.stringify({
            ...original,
            kind: 'delete',
            operationId: 'removed',
            parents: [original.operationId],
            envelope: null,
            objects: [],
          }),
          crypto.randomUUID()
        );
        f.bodies.set(removal.recordKey, new Blob([removal.recordText]));
      }
      f.bodies.set(successor.recordKey, new Blob([successor.recordText]));
      await prepareCatalogReplica({
        ...input,
        ...media,
        catalog: await f.refreshCatalog(),
        admission: await loadCatalogReplicaAdmission(admission),
      });
    });
    const state = async () => ({
      media: await db.get('media_library', entry.id),
      exported: await db.get('project_exports', projectExport.id),
      project: await db.get('video_projects', root.rootId),
      captures: await db.getAll('sync_capture'),
      owners: await db.getAll('asset_owners'),
      refs: await db.getAll('asset_refs'),
      files: await listAssetObjectIds(),
    });
    const before = await state();
    expect(await listReadyJournals()).toHaveLength(1);
    await expect(recoverStandaloneAssetPublications([syncReplicaPublicationAdapter])).resolves.toBe(
      1
    );
    expect(await listReadyJournals()).toEqual([]);
    if (rename) {
      expect(await state()).toMatchObject({
        project: before.project,
        refs: before.refs,
        media: { filename, createdAt: entry.createdAt },
        exported: { filename, mimeType: 'video/webm', createdAt: projectExport.createdAt },
      });
      return;
    }
    expect(await state()).toEqual(before);
    await expect(
      receiveSelectedCatalogRoot({
        ...input,
        catalog: await f.refreshCatalog(),
        scope: binding,
        authorization,
        selection: { ...media, operationId, sourceDigest: hashSyncText(operationText) },
      })
    ).rejects.toThrow('The prepared source was superseded.');
    expect(await listReadyJournals()).toEqual([]);
    expect(await state()).toEqual(before);
  }
);

it('applies recording visibility from verified resident streams after refusing corrupt local bytes', async () => {
  const { root, recordingId, envelope, record, receive, events } = await recordingReplica();
  const f = await receive();
  const project = await linkLibraryVideoProject(f);
  const telemetry = parseRecordingTelemetryEntry(await db.get('recording_telemetry', recordingId));
  const snapshot = telemetry?.recordingEventsSnapshot;
  if (!snapshot) throw new Error('Missing local event stream.');
  const previous = await db.getAll('sync_capture');
  const media = parseMediaLibraryEntry(await db.get('media_library', root.rootId));
  expect(media?.savedIndependently).not.toBe(false);
  const operationId = 'recording-hidden';
  const operationText = JSON.stringify({
    ...f.operation.operation,
    version: 4,
    operationId,
    parents: [f.operation.operation.operationId],
    envelope: {
      ...envelope,
      metadata: { ...parsePortableMediaMetadata(envelope.metadata), savedIndependently: false },
    },
  });
  const successor = await createSyncAttempt(operationText, crypto.randomUUID(), record.objects);
  f.bodies.set(successor.recordKey, new Blob([successor.recordText]));
  const catalog = await f.refreshCatalog();
  f.read.mockClear();
  const refresh = () =>
    receiveSelectedCatalogRoot({
      remote: f.remote,
      catalog,
      scope: binding,
      authorization,
      selection: { ...root, operationId, sourceDigest: hashSyncText(operationText) },
      signal: f.signal,
      residentOnly: true,
      binaryAdmission: 'resident',
    });
  const origin = await navigator.storage.getDirectory();
  const directory = await origin.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME);
  const objects = await directory.getDirectoryHandle('objects');
  const file = await objects.getFileHandle(snapshot.ref.assetId);
  async function replace(body: Blob) {
    const stream = await file.createWritable();
    await stream.write(body);
    await stream.close();
  }
  await replace(new Blob([new Uint8Array(events.size)]));
  await expect(refresh()).rejects.toThrow('On-demand incoming requires local verified objects.');
  expect(await db.getAll('sync_capture')).toEqual(previous);
  expect(parseMediaLibraryEntry(await db.get('media_library', root.rootId))).toEqual(media);
  await replace(events);
  await expect(refresh()).resolves.toEqual({ ...root, operationId });
  await expect(
    receiveSelectedCatalogRoot({
      remote: f.remote,
      catalog,
      scope: binding,
      authorization,
      selection: project,
      signal: f.signal,
      residentOnly: true,
      binaryAdmission: 'resident',
    })
  ).resolves.toMatchObject({ operationId: project.operationId });
  expect(parseMediaLibraryEntry(await db.get('media_library', root.rootId))).toMatchObject({
    savedIndependently: false,
    originalSaveId: media?.originalSaveId,
  });
  expect(parseRecordingTelemetryEntry(await db.get('recording_telemetry', recordingId))).toEqual(
    telemetry
  );
  expect((await readNativeCacheRootStatus(root)).repair).toEqual({
    operationId,
    expected: authorization,
  });
  expect(await db.count('asset_refs')).toBe(3);
  expect(await db.count('sync_outbox')).toBe(0);
  expect(f.read).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
});

async function recordingState(recordingId: string) {
  const keys = IDBKeyRange.bound([recordingId], [recordingId, []]);
  return {
    blocks: await db.getAll('recording_cursor_blocks', keys),
    cursor: await db.getAll('recording_cursor_trajectories', keys),
    events: await db.getAll('recording_events', keys),
    telemetry: await db.get('recording_telemetry', recordingId),
    project: await db.get('video_projects', root.rootId),
    owners: await db.getAll('asset_owners'),
    refs: await db.getAll('asset_refs'),
    captures: await db.getAll('sync_capture'),
    files: await listAssetObjectIds(),
  };
}

it('preserves a linked recording when a successor drops its cursor during receive or recovery', async () => {
  const { root, recordingId, receive, record, envelope } = await recordingReplica();
  const f = await receive();
  const metadata = parsePortableMediaMetadata(envelope.metadata);
  if (!metadata.recording?.telemetry) throw new Error('Missing recording telemetry.');
  delete metadata.recording.cursorAttachment;
  delete metadata.recording.telemetry.cursorTrajectory;
  const objects = envelope.objects.filter((item) => item.objectId !== 'cursor');
  const operationId = 'only-events';
  const operationText = JSON.stringify({
    ...f.operation.operation,
    operationId,
    parents: [f.operation.operation.operationId],
    envelope: parseRootEnvelope({
      descriptor: {
        ...envelope.descriptor,
        objectCount: objects.length,
        totalBytes: objects.reduce((total, item) => total + item.size, 0),
      },
      metadata,
      objects,
    }),
    objects: f.operation.operation.objects.filter((item) => item.objectId !== 'cursor'),
  });
  const successor = await createSyncAttempt(
    operationText,
    crypto.randomUUID(),
    record.objects.filter((item) => item.objectId !== 'cursor')
  );
  const admission = { scope: binding, authorization, ...root, dependencyMediaIds: [] };
  const input = {
    remote: f.remote,
    signal: f.signal,
    residentOnly: true as const,
    binaryAdmission: 'resident' as const,
  };
  // The project was already selected. It commits between durable preparation and replay.
  await linkLibraryVideoProject(f, async () => {
    f.bodies.set(successor.recordKey, new Blob([successor.recordText]));
    await prepareCatalogReplica({
      ...input,
      ...root,
      catalog: await f.refreshCatalog(),
      admission: await loadCatalogReplicaAdmission(admission),
    });
  });
  const previous = await recordingState(recordingId);
  expect(previous.blocks).toHaveLength(1);
  expect(previous.events.length).toBeGreaterThan(1);
  expect(await listReadyJournals()).toHaveLength(1);
  const catalog = await f.refreshCatalog();
  f.read.mockClear();
  await expect(recoverStandaloneAssetPublications([syncReplicaPublicationAdapter])).resolves.toBe(
    1
  );
  expect(await listReadyJournals()).toEqual([]);
  expect(await recordingState(recordingId)).toEqual(previous);
  await expect(
    receiveSelectedCatalogRoot({
      ...input,
      catalog,
      scope: binding,
      authorization,
      selection: { ...root, operationId, sourceDigest: hashSyncText(operationText) },
    })
  ).rejects.toThrow('The prepared source was superseded.');
  expect(await listReadyJournals()).toEqual([]);
  expect(await recordingState(recordingId)).toEqual(previous);
  expect(f.read).not.toHaveBeenCalled();
});

it('accepts fresh physical copies of identical recording streams under a linked project', async () => {
  const { root, recordingId, receive, record, envelope, cursor, events } = await recordingReplica();
  const f = await receive();
  await linkLibraryVideoProject(f);
  const before = parseRecordingTelemetryEntry(await db.get('recording_telemetry', recordingId));
  const operationId = 'same-streams';
  const metadata = parsePortableMediaMetadata(envelope.metadata);
  metadata.entry.tags = ['saved'];
  const operationText = JSON.stringify({
    ...f.operation.operation,
    operationId,
    parents: [f.operation.operation.operationId],
    envelope: { ...envelope, metadata },
  });
  const successor = await createSyncAttempt(operationText, crypto.randomUUID(), record.objects);
  f.bodies.set(successor.recordKey, new Blob([successor.recordText]));
  await receiveSelectedCatalogRoot({
    remote: f.remote,
    catalog: await f.refreshCatalog(),
    scope: binding,
    authorization,
    selection: { ...root, operationId, sourceDigest: hashSyncText(operationText) },
    signal: f.signal,
  });
  const after = parseRecordingTelemetryEntry(await db.get('recording_telemetry', recordingId));
  for (const [source, oldRef, newRef] of [
    [cursor, before?.cursorTrajectorySnapshot?.ref, after?.cursorTrajectorySnapshot?.ref],
    [events, before?.recordingEventsSnapshot?.ref, after?.recordingEventsSnapshot?.ref],
  ] as const) {
    if (!oldRef || !newRef) throw new Error('Expected both recording streams.');
    expect(oldRef.assetId).not.toBe(newRef.assetId);
    expect(oldRef.sha256).toBe(newRef.sha256);
    expect(await (await readAssetFile(newRef, 'stream.bin')).arrayBuffer()).toEqual(
      await source.arrayBuffer()
    );
  }
  expect(parseMediaLibraryEntry(await db.get('media_library', root.rootId))?.tags).toEqual([
    'saved',
  ]);
  expect(await db.count('video_projects')).toBe(1);
  expect(await listReadyJournals()).toEqual([]);
});

it.each(['saved', 'editing'] as const)(
  'rebuilds received Scenario %s history and presentation bytes without outgoing pins',
  async (kind) => {
    const project = createGuideProject('Guide', 'guide', 100);
    project.items.push(createGuideStep('Current', 'step'));
    const previous = { ...project, name: 'Previous' };
    const detached = detachScenarioHistory({
      ...createScenarioProjectEntry({ project, existing: undefined, updatedAt: 200 }),
      workspaceRevision: 2,
      history: [{ revision: 1, savedAt: 100, project: previous }],
      ...(kind === 'editing'
        ? {
            editingHistory: {
              version: 1 as const,
              past: [previous],
              future: [{ ...project, name: 'Future' }],
            },
            lastAcceptedActionId: '66666666-6666-4666-8666-666666666666',
          }
        : {}),
    });
    if (!detached.text) throw new Error('Expected Scenario history.');
    const portable = await encodeCapturedScenarioRoot({
      entry: detached.current,
      history: {
        blob: new Blob([detached.text], { type: 'application/json' }),
        sha256: hashSyncText(detached.text),
      },
      assets: [],
      documents: [],
      exports: [],
      refs: [],
      media: [],
      mediaDependencies: [],
      thumbnails: [],
      presentation: {
        aggregateKind: 'scenario',
        aggregateId: project.id,
        presentationRevision: 2,
        updatedAt: 200,
        thumbnailBlob: new Blob(['cover'], { type: 'image/png' }),
        previewBlob: new Blob(['preview'], { type: 'image/png' }),
      },
    });
    const files = new Map<string, string>();
    for (const source of portable.objects)
      files.set(source.ref.objectId, await (await readArchiveRootObjectSource(source)).text());
    const record = await attempt(portable.envelope, 'scenario-op');
    const f = await receiveRoot(
      { rootKind: 'scenario-project', rootId: project.id },
      'scenario-op',
      await withContentDigests(record, files),
      [],
      files
    );
    expect(await db.get('scenario_projects', project.id)).toMatchObject({ workspaceRevision: 3 });
    const saved = await db.getAll('sync_capture');
    expect(files.size).toBe(3);
    for (const id of files.keys()) f.bodies.delete(f.keyOf(id));
    await expect(f.repair()).resolves.toEqual({
      checked: 3,
      restored: 3,
      unavailable: 0,
      firstUnavailable: null,
    });
    expect(f.write).toHaveBeenCalledTimes(4);
    const published = await parseSyncAttemptText(await f.write.mock.calls[3]![1].text());
    expect(published.operation).toEqual(f.operation.operation);
    for (const { objectId, remoteKey } of published.objects)
      expect(await f.bodies.get(remoteKey)?.text()).toBe(files.get(objectId));
    expect(await db.getAll('sync_capture')).toEqual(saved);
  }
);

it('restores a received project original and export thumbnail without an outgoing operation', async () => {
  const f = await receiveProject();
  const receipts = await db.getAll('sync_capture');
  const thumbnail = parseMediaThumbnailEntry(await db.get('thumbnails', 'export:export'));
  expect(await thumbnail?.blob.text()).toBe('img');
  f.bodies.delete(f.keyOf('private'));
  f.damage('export-thumb');
  await expect(f.repair()).resolves.toEqual({
    checked: 6,
    restored: 2,
    unavailable: 0,
    firstUnavailable: null,
  });
  expect(f.write).toHaveBeenCalledTimes(3);
  const [recordKey, record] = f.write.mock.calls[2]!;
  const published = await parseSyncAttemptText(await record.text());
  expect(published.recordKey).toBe(recordKey);
  expect(published.operation).toEqual(f.operation.operation);
  expect(published.objects).toHaveLength(6);
  for (const item of published.objects) {
    if (item.objectId === 'private' || item.objectId === 'export-thumb') {
      expect(item.remoteKey).not.toBe(f.keyOf(item.objectId));
      expect(await f.bodies.get(item.remoteKey)?.text()).toBe(contents.get(item.objectId));
      expect(f.read.mock.calls.map(([key]) => key)).toContain(item.remoteKey);
    } else expect(item.remoteKey).toBe(f.keyOf(item.objectId));
  }
  expect(await f.bodies.get(f.keyOf('export-thumb'))?.text()).toBe('bad');
  expect(await db.getAll('sync_capture')).toEqual(receipts);
  await expect(f.repair()).resolves.toMatchObject({ restored: 0, unavailable: 0 });
  expect(f.write).toHaveBeenCalledTimes(3);
});

it('refuses foreign or damaged export images and retries only with the verified local thumbnail', async () => {
  const f = await receiveProject();
  const saved = parseProjectExportEntry(await db.get('project_exports', 'export'));
  const thumbnail = parseMediaThumbnailEntry(await db.get('thumbnails', 'export:export'));
  if (!saved || !thumbnail) throw new Error('Expected the received export and thumbnail.');
  f.damage('private');
  f.damage('export-thumb');
  const unavailable = { restored: 0, unavailable: 1, firstUnavailable: 3 };
  await db.put('project_exports', { ...saved, projectId: 'other' });
  await expect(f.repair()).resolves.toMatchObject(unavailable);
  await db.put('project_exports', saved);
  for (const blob of [
    new Blob(['img'], { type: 'image/jpeg' }),
    new Blob(['image'], { type: 'image/png' }),
    new Blob(['bad'], { type: 'image/png' }),
  ]) {
    await db.put('thumbnails', { ...thumbnail, blob });
    await expect(f.repair()).resolves.toMatchObject(unavailable);
  }
  const projectImage = parseMediaThumbnailEntry(
    await db.get('thumbnails', 'video-project:project')
  );
  if (!projectImage) throw new Error('Expected the project thumbnail.');
  f.damage('project-thumb');
  await db.put('thumbnails', { ...projectImage, blob: thumbnail.blob });
  await db.put('thumbnails', { ...thumbnail, blob: projectImage.blob });
  await expect(f.repair()).resolves.toMatchObject({ restored: 0, unavailable: 2 });
  expect(f.write).not.toHaveBeenCalled();
  await db.put('thumbnails', projectImage);
  await db.put('thumbnails', thumbnail);
  await expect(f.repair()).resolves.toMatchObject({ restored: 3, unavailable: 0 });
});

it('uses only the current received project presentation and its own thumbnail', async () => {
  const f = await receiveProject();
  const key = [root.rootKind, root.rootId];
  const presentation = parseAggregatePresentationEntry(
    await db.get('aggregate_presentations', key)
  );
  if (!presentation) throw new Error('Expected the received presentation.');
  for (const id of ['project-thumb', 'presentation', 'preview']) f.damage(id);
  await db.put('aggregate_presentations', { ...presentation, presentationRevision: 40 });
  await expect(f.repair()).resolves.toMatchObject({ restored: 0, unavailable: 2 });
  expect(f.write).not.toHaveBeenCalled();
  await db.put('aggregate_presentations', presentation);
  await expect(f.repair()).resolves.toMatchObject({ restored: 3, unavailable: 0 });
  expect(f.write).toHaveBeenCalledTimes(4);
});

it('blocks every upload if the received project generation changes after image verification', async () => {
  const f = await receiveProject();
  f.damage('private');
  f.damage('export-thumb');
  const key = JSON.stringify([
    'root-state',
    captureRootKey(binding.spaceId, root.rootKind, root.rootId),
  ]);
  const state = parseSyncCaptureRecord(await db.get('sync_capture', key));
  if (state?.kind !== 'root-state') throw new Error('Expected the received generation.');
  const replace = vi.fn(async () => {
    await db.put('sync_capture', { ...state, generation: state.generation + 1 });
  });
  await expect(f.repair(replace)).rejects.toMatchObject({ code: 'selection-changed' });
  expect(replace).toHaveBeenCalledOnce();
  expect(f.write).not.toHaveBeenCalled();
});
