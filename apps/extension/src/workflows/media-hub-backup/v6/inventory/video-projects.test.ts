import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMediaLibraryEntry,
  createVideoProjectEntry,
  createVideoProjectEntryWithMediaClip,
} from '../../../../composition/persistence/projects/index.test-support';

const mocks = vi.hoisted(() => ({ readInventoryAssetFile: vi.fn() }));

vi.mock('../../../../composition/persistence/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../composition/persistence/assets')>()),
  readAssetFile: (ref: { assetId: string }, filename: string) =>
    mocks.readInventoryAssetFile(undefined, ref.assetId, filename),
}));

import type { ArchivePathAllocator } from '../../../../composition/archive-transfer';
import {
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { assertPortableJson, parseRootEnvelope } from '../codec';
import { parsePortableVideoProjectMetadata } from '../root-codecs/projects';
import { createMediaHubBackupExportOptions } from '../options';
import { buildVideoProjectRootInventory } from './video-projects';
import { createVideoProjectHistoryChange } from '../../../../features/video/project/history-change';
import { createSha256Digest } from '@sniptale/platform/security/digest';

it('exports compact Montage branches and recovery without native history identities', async () => {
  const entry = createVideoProjectEntry({ name: 'Draft' });
  const anchor = { ...entry.project, name: 'Anchor' };
  const values = new Map([
    [
      'past-inverse',
      JSON.stringify(createVideoProjectHistoryChange({ ...anchor, name: 'Before' }, anchor)),
    ],
    [
      'future-inverse',
      JSON.stringify(createVideoProjectHistoryChange({ ...anchor, name: 'After' }, anchor)),
    ],
    ['recovery-inverse', JSON.stringify(createVideoProjectHistoryChange(anchor, entry.project))],
  ]);
  entry.history = {
    version: 1,
    epoch: 'private-epoch',
    past: [{ assetId: 'past-inverse' }],
    future: [{ assetId: 'future-inverse' }],
    recovery: { assetId: 'recovery-inverse' },
    sources: [],
  };
  entry.historyPublicationId = 'private-native-receipt';
  const refs = new Map(
    await Promise.all(
      [...values].map(
        async ([id, value]) =>
          [
            id,
            {
              ...ref(id, 'application/json', new TextEncoder().encode(value).byteLength),
              sha256: (await createSha256Digest(value)).slice('sha256:'.length),
            },
          ] as const
      )
    )
  );
  const base = database([], new Map(), [entry]);
  const db = {
    ...base,
    get: async (store: string, key: unknown) => {
      if (store === 'asset_refs' && typeof key === 'string') return refs.get(key);
      if (store === 'asset_owners' && Array.isArray(key) && typeof key[2] === 'string')
        return {
          ownerKind: 'video-project-history',
          ownerId: entry.id,
          role: key[2],
          assetId: key[2].slice('history:change:'.length),
        };
      return base.get(store, key);
    },
  };
  mocks.readInventoryAssetFile.mockImplementation(
    async (_db, id: string, filename: string) =>
      new File([values.get(id)!], filename, { type: 'application/json' })
  );
  const [root] = await buildVideoProjectRootInventory({
    db,
    paths,
    options: createMediaHubBackupExportOptions(),
  });
  if (!root) throw new Error('Missing project root.');
  const payload = await root.load();
  const metadata = parsePortableVideoProjectMetadata(payload.metadata);
  expect(metadata.entry).not.toHaveProperty('history');
  expect(metadata.entry).not.toHaveProperty('historyPublicationId');
  expect(metadata).toHaveProperty('history');
  expect(payload.objects).toHaveLength(3);
  expect(JSON.stringify(metadata)).not.toContain('private-epoch');
  expect(JSON.stringify(metadata)).not.toContain('private-native-receipt');
  expect(payload.objects.reduce((bytes, object) => bytes + object.ref.size, 0)).toBe(
    [...refs.values()].reduce((bytes, object) => bytes + object.size, 0)
  );
});

function assetEntry(id: string, assetId: string, mimeType: string, size: number) {
  return { id, assetId, mimeType, createdAt: 1, size };
}

function ref(assetId: string, mimeType: string, size: number) {
  return {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs', objectKey: `objects/${assetId}` },
    mimeType,
    sha256: null,
    size,
  };
}

function database(
  projectAssetEntries: unknown[],
  mediaEntries: Map<string, unknown>,
  projectRows: unknown[] = [],
  workspaceRows: unknown[] = []
) {
  const rows = new Map<string, unknown[]>([
    [PROJECT_ASSETS_STORE, projectAssetEntries],
    [VIDEO_WORKSPACES_STORE, workspaceRows],
  ]);
  return {
    get: async (store: string, key: unknown) => {
      if (store === MEDIA_LIBRARY_STORE) return mediaEntries.get(String(key));
      if (store === 'asset_refs') return ref(String(key), 'audio/mpeg', 8);
      if (store === VIDEO_WORKSPACES_STORE || store === VIDEO_WORKSPACE_DRAFTS_STORE)
        return rows.get(store)?.find((row) => (row as { aggregateId: string }).aggregateId === key);
      return projectAssetEntries.find((entry) => (entry as { id: string }).id === key);
    },
    getAll: async (store: string) => (store === VIDEO_PROJECTS_STORE ? projectRows : []),
    getAllFromIndex: async () => [],
    transaction: (_stores: string[]) => ({
      objectStore: (name: string) => ({
        index: () => ({ getAll: async () => [] }),
        get: async (key: string) =>
          rows.get(name)?.find((row) => (row as { aggregateId: string }).aggregateId === key),
      }),
      done: Promise.resolve(),
    }),
  };
}

const paths = {
  reserve: (segments: string[]) => segments.join('/'),
} as unknown as ArchivePathAllocator;

it('keeps a healthy backup root beside invalid metadata and a failed project source', async () => {
  const healthy = createVideoProjectEntry({ id: 'healthy' });
  const broken = createVideoProjectEntry({ id: 'broken-source' });
  const old = createVideoProjectEntry({ id: 'old-format' });
  const obsolete = { ...old, project: { ...old.project, templateInstances: [] } };
  const retired = { ...obsolete, __sniptaleRetiredVideoProjectV1: true };
  const db = database([], new Map(), [obsolete, broken, healthy]);
  const options = createMediaHubBackupExportOptions();
  const onOmittedRoot = vi.fn();
  const prepareRoot = vi.fn(async ({ rootId }: { rootId: string }) => {
    if (rootId === broken.id) throw new Error('Source unavailable');
  });

  const roots = await buildVideoProjectRootInventory({
    db,
    paths,
    options,
    prepareRoot,
    onOmittedRoot,
  });
  expect(roots.map((root) => root.descriptor.rootId)).toEqual([healthy.id]);
  expect(onOmittedRoot).toHaveBeenCalledTimes(2);
  await expect(buildVideoProjectRootInventory({ db, paths, options })).rejects.toThrow();
  await expect(
    buildVideoProjectRootInventory({
      db: database([], new Map(), [retired, healthy]),
      paths,
      options,
    })
  ).resolves.toHaveLength(1);
});

it.each([false, true])('counts invalid drafts only when included: %s', async (includeDrafts) => {
  const old = createVideoProjectEntry(
    { id: 'old-draft' },
    { lifecycle: { storageClass: 'temporary', updatedAt: 1, savedAt: null } }
  );
  const row = { ...old, project: { ...old.project, templateInstances: [] } };
  const onOmittedRoot = vi.fn();
  await expect(
    buildVideoProjectRootInventory({
      db: database([], new Map(), [row]),
      paths,
      options: createMediaHubBackupExportOptions({ includeDrafts }),
      onOmittedRoot,
    })
  ).resolves.toEqual([]);
  expect(onOmittedRoot).toHaveBeenCalledTimes(includeDrafts ? 1 : 0);
});

const REVIEW_AGGREGATE = 'project-asset:project-asset-1';

const workspaceRow = {
  aggregateId: REVIEW_AGGREGATE,
  formatVersion: 1,
  source: { duration: 4, width: 640, height: 360, size: 10, mimeType: 'video/webm' },
  revision: 2,
  cursor: 0,
  history: [],
  createdAt: 1,
  updatedAt: 2,
  sourceAssetId: 'local-video',
  advanced: {
    schemaVersion: 2,
    ui: { mode: 'advanced', tracks: { actions: true, zoom: false, audio: true } },
    zoom: { enabled: false, regions: [] },
    background: { enabled: false },
    audio: {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: [
        {
          id: 'm',
          assetId: 'project-asset:music',
          timelineStart: 0,
          sourceOffset: 0,
          duration: 2,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      ],
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readInventoryAssetFile.mockImplementation(
    async (_db: unknown, _assetId: string, filename: string) => new Blob([filename])
  );
});

describe('video project backup inventory', () => {
  it('ignores an unrelated invalid video project during selected image backup', async () => {
    const db = database([], new Map(), [{ id: 'unrelated-project', project: null }]);
    const roots = await buildVideoProjectRootInventory({
      db,
      options: createMediaHubBackupExportOptions({
        scope: 'selected',
        selected: { mediaAssetIds: ['image-one'], scenarioProjectIds: [], videoProjectIds: [] },
      }),
      paths,
    });
    expect(roots).toEqual([]);
  });

  it('still rejects an invalid video project explicitly selected for backup', async () => {
    const db = database([], new Map(), [{ id: 'selected-project', project: null }]);
    await expect(
      buildVideoProjectRootInventory({
        db,
        options: createMediaHubBackupExportOptions({
          scope: 'selected',
          selected: {
            mediaAssetIds: [],
            scenarioProjectIds: [],
            videoProjectIds: ['selected-project'],
          },
        }),
        paths,
      })
    ).rejects.toThrow('Stored video project is invalid');
  });

  it('does not silently drop a malformed row when a video project is selected', async () => {
    const db = database([], new Map(), [{ id: 123, project: null }]);
    await expect(
      buildVideoProjectRootInventory({
        db,
        options: createMediaHubBackupExportOptions({
          scope: 'selected',
          selected: {
            mediaAssetIds: [],
            scenarioProjectIds: [],
            videoProjectIds: ['selected-project'],
          },
        }),
        paths,
      })
    ).rejects.toThrow('Stored video project is invalid');
  });

  it.each(['video/webm', 'video/webm; codecs="vp8, opus"'])(
    'archives review-referenced external audio assets with portable-safe metadata: %s',
    async (mimeType) => {
      const entry = createVideoProjectEntryWithMediaClip();
      entry.project.assets[0]!.metadata.mimeType = mimeType;
      const sourceFile = new Blob([new Uint8Array(10)], { type: mimeType });
      mocks.readInventoryAssetFile.mockResolvedValueOnce(sourceFile);
      const db = database(
        [
          assetEntry('project-asset-1', 'local-video', mimeType, 10),
          assetEntry('music', 'local-music', 'audio/mpeg', 8),
        ],
        new Map([['project-asset:music', createMediaLibraryEntry({ filename: 'theme.mp3' })]]),
        [entry],
        [workspaceRow]
      );
      const roots = await buildVideoProjectRootInventory({
        db,
        options: createMediaHubBackupExportOptions({ includeDrafts: true, scope: 'all' }),
        paths,
      });
      expect(roots).toHaveLength(1);
      const payload = await roots[0]!.load();
      expect(() => assertPortableJson(payload.metadata)).not.toThrow();
      expect(() =>
        parseRootEnvelope({
          descriptor: roots[0]!.descriptor,
          metadata: payload.metadata,
          objects: payload.objects.map((object) => object.ref),
        })
      ).not.toThrow();
      expect(payload.objects[0]!.ref.mimeType).toBe('video/webm');
      if (mimeType.includes(';')) {
        expect(() =>
          parseRootEnvelope({
            descriptor: roots[0]!.descriptor,
            metadata: payload.metadata,
            objects: payload.objects.map((object) => ({ ...object.ref, mimeType })),
          })
        ).toThrow('Media backup object MIME type is invalid.');
      }
      expect(payload.objects[0]!.blob).toBe(sourceFile);
      expect(sourceFile.type).toBe(mimeType);
      const metadata = parsePortableVideoProjectMetadata(payload.metadata);
      expect(metadata.projectAssets[0]!.entry.mimeType).toBe(mimeType);
      const assets = metadata.projectAssets.map((asset) => ({
        id: asset.entry.id,
        filename: asset.filename,
      }));
      expect(assets).toEqual([
        { id: 'project-asset-1', filename: 'Asset 001.webm' },
        { id: 'music', filename: 'theme.mp3' },
      ]);
      expect(roots[0]!.descriptor.objectCount).toBe(2);
    }
  );

  it('rejects a project backup when a review-referenced asset is missing', async () => {
    const entry = createVideoProjectEntryWithMediaClip();
    // The review references project-asset:music but that store row is gone.
    const db = database(
      [assetEntry('project-asset-1', 'local-video', 'video/webm', 10)],
      new Map([]),
      [entry],
      [workspaceRow]
    );
    await expect(
      buildVideoProjectRootInventory({
        db,
        options: createMediaHubBackupExportOptions({ includeDrafts: true, scope: 'all' }),
        paths,
      })
    ).rejects.toThrow('Review-referenced project asset is missing: project-asset:music.');
  });
});

it.each([true, false])(
  'projects recording metadata privacy in full project backup: %s',
  async (includeTelemetry) => {
    const entry = createVideoProjectEntryWithMediaClip();
    entry.project.assets = [];
    entry.project.clips = [];
    const recordingMetadata = {
      captureMode: 'TAB' as const,
      displaySurface: 'browser' as const,
      actionCount: 5,
      hasPointer: false,
    };
    const exportEntry = {
      id: 'copy',
      projectId: entry.id,
      assetId: 'output',
      filename: 'copy.webm',
      createdAt: 1,
      size: 4,
      width: 320,
      height: 180,
      duration: 3,
      fps: 15,
      mimeType: 'video/webm',
      recordingMetadata,
    };
    const db = { ...database([], new Map(), [entry]), getAllFromIndex: async () => [exportEntry] };
    const [root] = await buildVideoProjectRootInventory({
      db,
      paths,
      options: createMediaHubBackupExportOptions({ includeTelemetry }),
    });
    const portable = parsePortableVideoProjectMetadata((await root!.load()).metadata);
    expect(portable.projectExports[0]?.entry.recordingMetadata).toEqual(
      includeTelemetry ? recordingMetadata : undefined
    );
    expect(root!.summary.telemetryCount).toBe(includeTelemetry ? 1 : 0);
  }
);

it('preserves private representation visibility in the portable project inventory', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  const db = database([assetEntry('project-asset-1', 'local-video', 'video/webm', 10)], new Map(), [
    entry,
  ]);
  const roots = await buildVideoProjectRootInventory({
    db,
    options: createMediaHubBackupExportOptions({ includeDrafts: true, scope: 'all' }),
    paths,
  });
  const payload = await roots[0]!.load();
  const metadata = parsePortableVideoProjectMetadata(payload.metadata);
  expect(metadata.projectAssets[0]).toMatchObject({ publishToLibrary: false });
});

it('retains exact project and private Review asset descriptors without reading unloaded files', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  const video = {
    ...ref('local-video', 'video/webm', 10),
    location: { kind: 'opfs' as const, objectKey: 'objects/local-video' },
  };
  const music = {
    ...ref('local-music', 'audio/mpeg', 8),
    location: { kind: 'opfs' as const, objectKey: 'objects/local-music' },
  };
  const base = database(
    [
      assetEntry('project-asset-1', video.assetId, video.mimeType, video.size),
      assetEntry('music', music.assetId, music.mimeType, music.size),
    ],
    new Map(),
    [entry],
    [workspaceRow]
  );
  const db = {
    ...base,
    get: async (store: string, key: unknown) =>
      store === 'asset_refs'
        ? key === video.assetId
          ? video
          : key === music.assetId
            ? music
            : undefined
        : base.get(store, key),
  };
  const onObject = vi.fn();
  const roots = await buildVideoProjectRootInventory({
    db,
    options: createMediaHubBackupExportOptions({ includeDrafts: true }),
    paths,
    deferredAssets: {
      refs: new Map([
        [video.assetId, video],
        [music.assetId, music],
      ]),
      onObject,
    },
  });
  const loaded = await roots[0]!.load();
  const metadata = parsePortableVideoProjectMetadata(loaded.metadata);
  expect(loaded.objects).toEqual([]);
  expect(roots[0]!.descriptor).toMatchObject({ objectCount: 2, totalBytes: 18 });
  expect(metadata.projectAssets).toHaveLength(2);
  expect(onObject).toHaveBeenCalledTimes(2);
  expect(mocks.readInventoryAssetFile).not.toHaveBeenCalled();
});

it('shares selected and draft project export eligibility with Library preparation', async () => {
  const { isVideoProjectBackupSelected } = await import('./video-projects');
  const options = createMediaHubBackupExportOptions({
    scope: 'selected',
    selected: { mediaAssetIds: [], scenarioProjectIds: [], videoProjectIds: ['included', 'draft'] },
  });
  expect(isVideoProjectBackupSelected('included', undefined, options)).toBe(true);
  expect(isVideoProjectBackupSelected('draft', { storageClass: 'temporary' }, options)).toBe(false);
  expect(isVideoProjectBackupSelected('other', undefined, options)).toBe(false);
  expect(
    isVideoProjectBackupSelected(
      'draft',
      { storageClass: 'temporary' },
      { ...options, includeDrafts: true }
    )
  ).toBe(true);
});
