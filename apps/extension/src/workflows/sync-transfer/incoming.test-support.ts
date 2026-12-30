import { expect, type Mock } from 'vitest';
import cursorFixture from '../../features/video/project/cursor-trajectory/fixtures.json';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import {
  createMediaLibraryEntry,
  createVideoProjectEntryWithMediaClip,
  createProjectExportEntry,
} from '../../composition/persistence/projects/index.test-support';
import type { AssetRef } from '../../composition/persistence/assets';
import { createProjectExportParts } from '../../composition/persistence/sync-capture/project-export-parts';
import { VideoProjectAssetType } from '../../features/video/project/types';
import {
  encodePortableVideoProjectAssetRefs,
  parsePortableVideoProjectMetadata,
} from '../media-hub-backup/v6/root-codecs/projects';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { projectSyncCatalog, type CatalogAttempt } from './catalog-graph';
import { createSyncAttempt, hashSyncText, parseSyncAttemptText } from './wire-record';

import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import type { stageRootObjects } from '../media-hub-backup/v6/staging';

type IncomingTestIO = {
  active: boolean;
  reading: boolean;
  staged: string[];
  scenarioPredecessor: Mock;
  predecessor: Mock;
  discard: Mock;
  read: Mock;
  journal: Mock;
  stage: Mock;
};

export const mediaId = 'project-asset:source';
export const sha = hashSyncText('\0\0\0');
export const ref = (assetId: string): AssetRef => ({
  assetId,
  createdAt: 1,
  location: { kind: 'opfs', objectKey: `objects/${assetId}` },
  mimeType: 'image/png',
  size: 3,
  sha256: sha,
});
export const object = (objectId: string, filename: string) => ({
  objectId,
  path: `_sniptale/assets/${objectId}/${filename}`,
  filename,
  mimeType: 'image/png',
  size: 3,
});
export function mediaEnvelope() {
  const entry = createMediaLibraryEntry({
    id: mediaId,
    filename: 'original.png',
    source: { kind: 'project-asset', projectAssetId: 'source' },
    mimeType: 'image/png',
    size: 3,
    workspaceRevision: 0,
    lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
  });
  return {
    entry,
    envelope: parseRootEnvelope({
      descriptor: {
        rootKind: 'media',
        rootId: mediaId,
        mediaSubtype: 'library-item',
        metadataPath: 'Metadata/root.json',
        objectCount: 1,
        totalBytes: 3,
      },
      metadata: {
        entry,
        originalObjectId: 'original',
        projectAsset: { id: 'source', mimeType: 'image/png', size: 3, createdAt: 1 },
      },
      objects: [object('original', 'original.png')],
    }),
  };
}
function recordingStream(blocks: readonly { utf8: string }[]) {
  return new Blob(
    blocks.flatMap(({ utf8 }) => {
      const bytes = new TextEncoder().encode(utf8);
      const length = new DataView(new ArrayBuffer(4));
      length.setUint32(0, bytes.byteLength, true);
      return [length.buffer, bytes];
    }),
    { type: 'application/octet-stream' }
  );
}

export function recordingSource() {
  const vector = cursorFixture.canonicalVectors[0];
  if (!vector?.value || !vector.utf8) throw new Error('Missing cursor fixture.');
  const cursor = recordingStream([{ utf8: vector.utf8 }]);
  const events = recordingStream(eventsFixture.blocks);
  const cursorTrajectory = {
    format: cursorFixture.format,
    formatVersion: 1,
    algorithm: cursorFixture.algorithm,
    encoding: cursorFixture.encoding,
    trajectoryId: vector.value.trajectoryId,
    state: 'complete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: vector.value.records.length,
    totalSamples: vector.value.records.filter((row) => row.kind === 'sample').length,
    totalBytes: vector.bytes,
    streamSha256: vector.streamSha256,
  };
  const recordingId = 'source';
  const root = { rootKind: 'media' as const, rootId: 'recording:source' };
  const entry = createMediaLibraryEntry({
    id: root.rootId,
    source: { kind: 'recording', recordingId },
    kind: 'recording',
    filename: 'source.webm',
    originalFilename: 'source.webm',
    mimeType: 'video/webm',
    size: 3,
    workspaceRevision: 0,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  const metadata = {
    entry,
    originalObjectId: 'video',
    recording: {
      entry: {
        id: recordingId,
        createdAt: 1,
        filename: entry.filename,
        mimeType: entry.mimeType,
        size: 3,
      },
      telemetry: {
        recordingId,
        createdAt: 1,
        updatedAt: 1,
        captureMode: null,
        viewport: null,
        cursorTrack: null,
        actionEvents: [],
        signals: [],
        cursorTrajectory,
        recordingEvents: eventsFixture.descriptor,
      },
      cursorAttachment: {
        recordingId,
        sourceRecordingId: vector.value.recordingId,
        width: 1280,
        height: 800,
        descriptor: cursorTrajectory,
        objectId: 'cursor',
      },
      eventsAttachment: {
        recordingId,
        sourceRecordingId: eventsFixture.recordingId,
        descriptor: eventsFixture.descriptor,
        objectId: 'events',
      },
    },
  };
  const envelope = parseRootEnvelope({
    descriptor: {
      ...root,
      mediaSubtype: 'library-item',
      metadataPath: 'Metadata/root.json',
      objectCount: 3,
      totalBytes: 3 + cursor.size + events.size,
    },
    metadata,
    objects: [
      { ...object('video', entry.filename), mimeType: entry.mimeType },
      { ...object('cursor', 'cursor.bin'), mimeType: cursor.type, size: cursor.size },
      { ...object('events', 'events.bin'), mimeType: events.type, size: events.size },
    ],
  });
  const objects = [
    { objectId: 'video', sha256: hashSyncText('rec') },
    { objectId: 'cursor', sha256: vector.streamSha256 },
    { objectId: 'events', sha256: eventsFixture.descriptor.streamSha256 },
  ];
  return { metadata, envelope, objects, root, cursor, events, recordingId, vector };
}

export function recordingProjectEnvelope(mediaId: string) {
  const root = { rootKind: 'video-project', rootId: 'project' };
  const entry = createVideoProjectEntryWithMediaClip({ id: root.rootId });
  const asset = entry.project.assets[0]!;
  asset.source = { kind: 'library-asset', mediaId };
  asset.metadata = { ...asset.metadata, size: 3 };
  return parseRootEnvelope({
    descriptor: { ...root, metadataPath: 'Metadata/root.json', objectCount: 0, totalBytes: 0 },
    metadata: {
      entry: { ...entry, project: encodePortableVideoProjectAssetRefs(entry.project) },
      projectAssets: [],
      projectExports: [],
    },
    objects: [],
  });
}

export function projectEnvelope() {
  const entry = createVideoProjectEntryWithMediaClip({ id: 'project' });
  const asset = entry.project.assets[0]!;
  asset.type = VideoProjectAssetType.IMAGE;
  asset.source = { kind: 'project-asset', projectAssetId: 'private' };
  asset.metadata = { ...asset.metadata, mimeType: 'image/png', size: 3, duration: null };
  entry.project.assets.push({
    ...structuredClone(asset),
    id: 'borrowed',
    source: { kind: 'library-asset', mediaId },
  });
  const { assetId: _assetId, ...exported } = createProjectExportEntry({
    id: 'export',
    projectId: entry.id,
    mimeType: 'image/png',
    size: 3,
    filename: 'saved.png',
  });
  return parseRootEnvelope({
    descriptor: {
      rootKind: 'video-project',
      rootId: entry.id,
      metadataPath: 'Metadata/root.json',
      objectCount: 2,
      totalBytes: 6,
    },
    metadata: {
      entry: { ...entry, project: encodePortableVideoProjectAssetRefs(entry.project) },
      projectAssets: [
        {
          entry: { id: 'private', mimeType: 'image/png', size: 3, createdAt: 1 },
          filename: 'private.png',
          objectId: 'private',
          publishToLibrary: false,
        },
      ],
      projectExports: [{ entry: exported, objectId: 'export' }],
    },
    objects: [object('private', 'private.png'), object('export', 'saved.png')],
  });
}
export async function projectWithExportsAttempt(
  count = 33,
  operationId = 'project-op',
  number = 2
): Promise<CatalogAttempt> {
  const envelope = projectEnvelope();
  const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
  const sample = metadata.projectExports[0]!.entry;
  const exports = Array.from({ length: count }, (_, index) => {
    const id = `export-${index}`;
    return {
      entry: { ...sample, id },
      objectId: id,
      libraryMediaId: `export:${id}`,
    };
  });
  const objects = [
    envelope.objects.find((item) => item.objectId === 'private')!,
    ...exports.map((item) => object(item.objectId, item.entry.filename)),
  ];
  return attempt(
    parseRootEnvelope({
      descriptor: {
        ...envelope.descriptor,
        objectCount: objects.length,
        totalBytes: objects.reduce((total, item) => total + item.size, 0),
      },
      metadata: {
        ...metadata,
        projectExports: count > 32 ? createProjectExportParts(metadata.entry.id, exports) : exports,
      },
      objects,
    }),
    operationId,
    number,
    [],
    count > 32 ? 5 : 1
  );
}

export async function attempt(
  envelope: ReturnType<typeof projectEnvelope>,
  operationId: string,
  number = 1,
  parents: string[] = [],
  version = 1,
  digests: ReadonlyMap<string, string> = new Map()
): Promise<CatalogAttempt> {
  const dependencies =
    envelope.descriptor.rootKind === 'video-project' ? [{ mediaId, basis: ['media-op'] }] : [];
  const operationText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version,
    spaceId: 'space',
    operationId,
    rootKind: envelope.descriptor.rootKind,
    rootId: envelope.descriptor.rootId,
    kind: 'edit',
    parents,
    dependencies,
    envelope,
    objects: envelope.objects.map(({ objectId }) => ({
      objectId,
      sha256: digests.get(objectId) ?? sha,
    })),
  });
  const physical = await createSyncAttempt(
    operationText,
    `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`
  );
  const parsed = await parseSyncAttemptText(physical.recordText);
  return { ...parsed, operationText };
}
export async function fixture(project = false, duplicate = false) {
  const media = mediaEnvelope();
  const mediaAttempt = await attempt(media.envelope, 'media-op');
  const selected = project ? await attempt(projectEnvelope(), 'project-op', 2) : mediaAttempt;
  const attempts = [mediaAttempt, ...(project ? [selected] : [])];
  if (duplicate)
    attempts.push(
      await attempt(
        project ? projectEnvelope() : media.envelope,
        project ? 'project-op' : 'media-op',
        3
      )
    );
  const reads: string[] = [];
  const data = new Map(
    attempts.flatMap((item) =>
      item.objects.map((row) => [row.remoteKey, new Blob([new Uint8Array(3)])] as const)
    )
  );
  const remote: SyncRemoteStore = {
    stat: async () => {
      throw new Error('This read workflow must not stat originals.');
    },
    list: async () => ({ objects: [], prefixes: [], nextCursor: null }),
    write: async () => {
      throw new Error('Incoming must not write remotely.');
    },
    read: async (key) => {
      reads.push(key);
      const body = data.get(key);
      if (!body) throw new SyncRemoteError('missing');
      return body.stream();
    },
  };
  const catalog = {
    ...projectSyncCatalog('space', attempts),
    invalid: [],
    metadataBytes: 0,
    pages: 1,
  };
  return {
    selected,
    catalog,
    remote,
    reads,
    data,
    admission: {
      connectionGeneration: 7,
      spaceId: 'space',
      profileCreatedAt: 1,
      expectedBasis: [],
      expectedLocalGeneration: 0,
      expectedWorkspaceRevision: null,
      dependencies: project
        ? [
            {
              entry: media.entry,
              ref: ref('borrowed'),
              expectedGeneration: 1,
              expectedBasis: ['media-op'],
            },
          ]
        : [],
    },
  };
}
export function resetIncomingTestIO(io: IncomingTestIO) {
  io.scenarioPredecessor.mockResolvedValue([]);
  io.staged = [];
  io.active = false;
  io.reading = false;
  io.predecessor.mockImplementation(async () => {
    expect(io.reading).toBe(true);
    return null;
  });
  io.discard.mockResolvedValue(undefined);
  io.read.mockImplementation(
    async () => new File([new Uint8Array(3)], 'original.png', { type: 'image/png' })
  );
  io.journal.mockImplementation(async (payload) => {
    expect(io.active).toBe(true);
    return { journalId: 'ready', payload };
  });
  io.stage.mockImplementation(async (args: Parameters<typeof stageRootObjects>[0]) => {
    expect(io.active).toBe(true);
    const staged = [];
    for (const item of args.objects) {
      expect(args.expectedSha256?.get(item.objectId)).toBe(sha);
      const source = await args.readObject(item);
      await source.pipeTo(new WritableStream({ write() {} }));
      staged.push({ objectId: item.objectId, ref: ref(`staged-${item.objectId}`) });
      io.staged.push(item.objectId);
    }
    return staged;
  });
}
