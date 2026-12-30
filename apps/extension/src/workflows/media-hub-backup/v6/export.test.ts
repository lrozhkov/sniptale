import { createValidGlPresetSourceEntry } from '../../../composition/persistence/effect-bundles/fixture.test-support';
import {
  encodeEffectBundleMetadata,
  visualCatalogMetadataRootId,
} from './root-codecs/effect-bundle';
import { describe, expect, it, vi } from 'vitest';
import { openArchiveReader } from '../../../composition/archive-transfer';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import { inspectMediaHubBackupV6 } from './inspect';
import { buildMediaHubBackupExportPlanV6, exportMediaHubBackupV6 } from './export';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { MAX_ROOT_METADATA_BYTES } from './contracts';
import { assertMetadataJson } from './codec';
import { parseBackupRootEnvelope } from './shared-object-envelope';
import { decodeBackupMetadata } from './metadata-transport';
import type { MediaHubBackupRootInventoryItem } from './contracts';
import { createPersistedEditorDocumentFixture } from '../../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { encodePortableEditorDocument } from './root-codecs/editor-document';
import { createVideoProjectEntry } from '../../../composition/persistence/projects/index.test-support';
import { createGuideProject } from '../../../features/scenario/project/public';
import {
  encodePortableScenarioProjectEntry,
  encodePortableVideoProjectAssetRefs,
} from './root-codecs/projects';

it.each(['library-folders-v2', 'library-folders-v3'] as const)(
  'exports exact streamed object bytes through %s',
  async (layout) => {
    const item = root('immutable cursor block');
    const payload = await item.load();
    const open = vi.fn(async () => ({
      size: 22,
      pipeTo: (sink: WritableStream<Uint8Array>, signal?: AbortSignal) =>
        new Blob(['immutable cursor block']).stream().pipeTo(sink, signal ? { signal } : {}),
    }));
    const lazy: MediaHubBackupRootInventoryItem = {
      ...item,
      load: async () => ({
        ...payload,
        objects: payload.objects.map((object) => ({ ref: object.ref, open })),
      }),
    };
    const plan = buildMediaHubBackupExportPlanV6({
      layout,
      roots: [lazy],
      privacy: { includeSourceMetadata: true, includeTelemetry: true, includeWebSnapshots: false },
    });
    const output = createArchiveMemorySink();
    await exportMediaHubBackupV6({ plan, sink: output.sink });
    const archive = await openArchiveReader(output.blob());
    try {
      const entry = archive.entry('Screenshots/capture.png');
      if (!entry) throw new Error('Missing immutable block.');
      expect(await entry.text()).toBe('immutable cursor block');
    } finally {
      await archive.close();
    }
    expect(open).toHaveBeenCalled();
  }
);

const favicon =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlH0H8AAAAASUVORK5CYII=';

it.each(['library-folders-v2', 'library-folders-v3'] as const)(
  'roundtrips authored headers through %s',
  async (layout) => {
    const item = root('123456');
    item.descriptor.rootId = 'recording:one';
    item.descriptor.metadataPath = '_sniptale/metadata/media/recording%3Aone.json';
    const metadata = {
      entry: {
        id: 'recording:one',
        kind: 'recording',
        filename: 'one.webm',
        originalFilename: 'one.webm',
        source: { kind: 'recording', recordingId: 'one' },
        mimeType: 'video/webm',
        createdAt: 1,
        updatedAt: 1,
        duration: 2,
        size: 6,
        width: 640,
        height: 360,
        sourceUrl: null,
        sourceTitle: null,
        sourceFavicon: null,
        tags: [],
      },
      originalObjectId: 'object-000001',
      recording: {
        entry: { id: 'one', filename: 'one.webm', createdAt: 1, mimeType: 'video/webm', size: 6 },
      },
      videoReview: {
        workspace: {
          aggregateId: 'recording:one',
          formatVersion: 1,
          source: { duration: 2, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
          revision: 1,
          cursor: 0,
          history: [],
          advanced: {
            ...createQuickEditAdvancedState(),
            windowHeader: {
              ...DEFAULT_WINDOW_HEADER,
              faviconEnabled: true,
              faviconSource: 'file',
              faviconDataUrl: favicon,
              title: 'Qk ordinary title',
            },
          },
          createdAt: 1,
          updatedAt: 1,
        },
        draft: null,
      },
    };
    const original = await item.load();
    const objects = original.objects.map((object) => ({
      blob: new Blob([object.blob], { type: 'video/webm' }),
      ref: { ...object.ref, mimeType: 'video/webm' },
    }));
    const second = structuredClone(metadata);
    second.entry.id = 'recording:two';
    second.entry.source.recordingId = 'two';
    second.recording.entry.id = 'two';
    second.videoReview.workspace.aggregateId = 'recording:two';
    assertMetadataJson(second);
    const portable: unknown = metadata;
    assertMetadataJson(portable);
    const plan = buildMediaHubBackupExportPlanV6({
      layout,
      roots: [
        { ...item, load: async () => ({ metadata: portable, objects }) },
        {
          ...item,
          descriptor: {
            ...item.descriptor,
            rootId: 'recording:two',
            metadataPath: '_sniptale/metadata/media/recording%3Atwo.json',
          },
          load: async () => ({
            metadata: second,
            objects: objects.map((object) => ({
              ...object,
              ref: { ...object.ref, path: 'Recordings/two.webm' },
            })),
          }),
        },
      ],
      privacy: { includeSourceMetadata: true, includeTelemetry: false, includeWebSnapshots: false },
    });
    const sink = createArchiveMemorySink();
    await exportMediaHubBackupV6({ plan, sink: sink.sink });
    const inspected = await inspectMediaHubBackupV6(sink.blob());
    expect(inspected.manifest.layout).toBe(layout);
    if (layout === 'library-folders-v3') expect(inspected.manifest.sharedObjects).toHaveLength(1);
    const reader = await openArchiveReader(sink.blob());
    try {
      for (const descriptor of inspected.descriptors) {
        const value: unknown = JSON.parse(await reader.entry(descriptor.metadataPath)!.text());
        const { envelope } = parseBackupRootEnvelope(value, inspected.manifest);
        const decoded = await decodeBackupMetadata(reader, envelope);
        expect(JSON.stringify(decoded.envelope.metadata)).toContain(favicon);
        expect(JSON.stringify(decoded.envelope.metadata)).toContain('Qk ordinary title');
      }
    } finally {
      await reader.close();
    }
  }
);

it('refuses oversized v1 root JSON before finalizing a successful backup', async () => {
  const item = root();
  const original = await item.load();
  const sink = createArchiveMemorySink();
  const plan = buildMediaHubBackupExportPlanV6({
    roots: [
      {
        ...item,
        load: async () => ({
          ...original,
          metadata: { parts: Array(5).fill('я'.repeat(MAX_ROOT_METADATA_BYTES / 8)) },
        }),
      },
    ],
    privacy: { includeSourceMetadata: false, includeTelemetry: false, includeWebSnapshots: false },
  });
  await expect(exportMediaHubBackupV6({ plan, sink: sink.sink })).rejects.toThrow('budget');
});

it.each([-1, 0, 1])('matches the reader UTF-8 root budget at delta %i', async (delta) => {
  const item = root();
  const payload = await item.load();
  const parts = ['', '', '', ''];
  const overhead = new TextEncoder().encode(
    JSON.stringify({
      descriptor: item.descriptor,
      metadata: { parts },
      objects: payload.objects.map((object) => object.ref),
    })
  ).byteLength;
  let remaining = MAX_ROOT_METADATA_BYTES + delta - overhead;
  for (let index = 0; index < 4; index++) {
    const count = Math.min(1024 * 1024, remaining);
    parts[index] = 'x'.repeat(count);
    remaining -= count;
  }
  const plan = buildMediaHubBackupExportPlanV6({
    roots: [{ ...item, load: async () => ({ ...payload, metadata: { parts } }) }],
    privacy: { includeSourceMetadata: false, includeTelemetry: false, includeWebSnapshots: false },
  });
  const output = createArchiveMemorySink();
  if (delta > 0) {
    await expect(exportMediaHubBackupV6({ plan, sink: output.sink })).rejects.toThrow('budget');
    return;
  }
  await exportMediaHubBackupV6({ plan, sink: output.sink });
  const reader = await openArchiveReader(output.blob());
  try {
    expect(
      new TextEncoder().encode(
        await reader.entry(item.descriptor.metadataPath)!.text(MAX_ROOT_METADATA_BYTES)
      ).byteLength
    ).toBe(MAX_ROOT_METADATA_BYTES + delta);
  } finally {
    await reader.close();
  }
});

function root(bytes = 'media') {
  const blob = new Blob([bytes], { type: 'image/png' });
  const descriptor = {
    mediaSubtype: 'library-item' as const,
    metadataPath: '_sniptale/metadata/media/media-000001.json',
    objectCount: 1,
    rootId: 'media-000001',
    rootKind: 'media' as const,
    totalBytes: blob.size,
  };
  return {
    descriptor,
    load: vi.fn(async () => ({
      metadata: {
        entry: { id: descriptor.rootId, source: { kind: 'screenshot' }, tags: [] },
        originalObjectId: 'object-000001',
      },
      objects: [
        {
          blob,
          ref: {
            filename: 'capture.png',
            mimeType: 'image/png',
            objectId: 'object-000001',
            path: 'Screenshots/capture.png',
            size: blob.size,
          },
        },
      ],
    })),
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

function effectBundleRoot() {
  const entry = createValidGlPresetSourceEntry(),
    blob = new Blob([entry.source], { type: 'application/json' }),
    objectId = 'effect-bundle-000001-object-000001';
  const metadata = encodeEffectBundleMetadata({ entry, objectIds: [objectId] });
  assertMetadataJson(metadata);
  const rootId = visualCatalogMetadataRootId(metadata);
  return {
    descriptor: {
      mediaSubtype: 'effect-bundle' as const,
      metadataPath: `_sniptale/metadata/media/effect-bundle-${encodeURIComponent(rootId)}.json`,
      objectCount: 1,
      rootId,
      rootKind: 'media' as const,
      totalBytes: blob.size,
    },
    load: vi.fn(async () => ({
      metadata,
      objects: [
        {
          blob,
          ref: {
            filename: 'source.json',
            mimeType: 'application/json',
            objectId,
            path: `_sniptale/assets/${objectId}/source.json`,
            size: blob.size,
          },
        },
      ],
    })),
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

function projectRoot(kind: 'scenario-project' | 'video-project', id: string) {
  return {
    descriptor: {
      metadataPath: `_sniptale/metadata/${kind}/${id}.json`,
      objectCount: 0,
      rootId: id,
      rootKind: kind,
      totalBytes: 0,
    },
    load: vi.fn(async () => ({ metadata: {}, objects: [] })),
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

describe('media backup v6 archive writing', () => {
  it('round-trips bounded saved Gallery views through the manifest', async () => {
    const plan = buildMediaHubBackupExportPlanV6({
      archiveId: 'archive-views',
      exportedAt: '2026-08-20T00:00:00.000Z',
      galleryViews: [
        {
          createdAt: 1,
          filters: {
            activeTags: ['review'],
            facetFilters: {
              created: [],
              duration: [],
              format: ['png'],
              resolution: [],
              size: [],
              source: ['example.com'],
              updated: [],
            },
            scope: 'library',
          },
          folderFilter: 'screenshot',
          id: 'view-1',
          name: 'Review',
          updatedAt: 1,
        },
      ],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
      roots: [],
    });
    const output = createArchiveMemorySink();
    await exportMediaHubBackupV6({ plan, sink: output.sink });

    const inspected = await inspectMediaHubBackupV6(output.blob());
    expect(inspected.manifest.galleryViews).toEqual(plan.manifest.galleryViews);
  });

  it('writes a sequential closed archive without loading roots during preflight', async () => {
    const item = root();
    const plan = buildMediaHubBackupExportPlanV6({
      archiveId: 'archive-000001',
      exportedAt: '2026-08-20T00:00:00.000Z',
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: true,
      },
      roots: [item],
    });
    expect(item.load).not.toHaveBeenCalled();
    const output = createArchiveMemorySink();
    const progress = vi.fn();
    await exportMediaHubBackupV6({ onProgress: progress, plan, sink: output.sink });
    expect(item.load).toHaveBeenCalledTimes(1);
    const inspected = await inspectMediaHubBackupV6(output.blob());
    expect(inspected.manifest.totals).toMatchObject({ bytes: 5, objects: 1, roots: 1 });
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({ bytesRead: 5, currentFilename: null, rootsComplete: 1 })
    );
    const reader = await openArchiveReader(output.blob());
    expect(
      reader
        .entries()
        .map((entry) => entry.path)
        .sort()
    ).toEqual([
      'Screenshots/capture.png',
      '_sniptale/catalog/media-000001.ndjson',
      '_sniptale/manifest.json',
      '_sniptale/metadata/media/media-000001.json',
    ]);
    await reader.close();
  });

  it('aborts the sink on source-size drift', async () => {
    const item = root();
    item.descriptor.totalBytes = 4;
    const plan = buildMediaHubBackupExportPlanV6({
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: true,
      },
      roots: [item],
    });
    const output = createArchiveMemorySink();
    await expect(exportMediaHubBackupV6({ plan, sink: output.sink })).rejects.toThrow('totals');
    expect(output.aborted).toBe(true);
  });

  it('writes effect-bundle metadata that the strict inspector accepts', async () => {
    const plan = buildMediaHubBackupExportPlanV6({
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: true,
      },
      roots: [effectBundleRoot()],
    });
    const output = createArchiveMemorySink();
    await exportMediaHubBackupV6({ plan, sink: output.sink });
    await expect(inspectMediaHubBackupV6(output.blob())).resolves.toMatchObject({
      rootKeys: [`media:effect-bundle:${effectBundleRoot().descriptor.rootId}`],
    });
  });
});

describe('media backup v6 export planning', () => {
  it('rejects duplicate root identities before writing', () => {
    const item = root();
    expect(() =>
      buildMediaHubBackupExportPlanV6({
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: true,
        },
        roots: [item, item],
      })
    ).toThrow('identity is duplicated');
  });

  it('orders scenario roots before dependent video roots', () => {
    const plan = buildMediaHubBackupExportPlanV6({
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
      roots: [projectRoot('video-project', 'video'), projectRoot('scenario-project', 'scenario')],
    });

    expect(plan.roots.map((item) => item.descriptor.rootKind)).toEqual([
      'scenario-project',
      'video-project',
    ]);
    expect(plan.manifest.catalogs.map((catalog) => catalog.rootKind)).toEqual([
      'scenario-project',
      'video-project',
    ]);
  });
});

it('compresses declared JSON transport while leaving the readable original available', async () => {
  const item = root('original');
  const payload = await item.load();
  const metadata = {
    ...payload.metadata,
    entry: { ...payload.metadata.entry, sourceTitle: 'caption '.repeat(1000) },
  };
  const authored = { ...payload, metadata };
  const plan = buildMediaHubBackupExportPlanV6({
    layout: 'library-folders-v2',
    roots: [{ ...item, load: async () => authored }],
    privacy: { includeSourceMetadata: true, includeTelemetry: false, includeWebSnapshots: false },
  });
  const sink = createArchiveMemorySink();
  await exportMediaHubBackupV6({ plan, sink: sink.sink });
  const reader = await openArchiveReader(sink.blob());
  try {
    const json = reader.entries().find((entry) => entry.path.endsWith('/root.json'));
    expect(json).toBeDefined();
    expect(json!.compressedSize).toBeLessThan(json!.size / 2);
    expect(await reader.entry('Screenshots/capture.png')!.text()).toBe('original');
  } finally {
    await reader.close();
  }
});

function portableMediaRoot(args: {
  id: string;
  bodyText: string;
  thumbnailText?: string;
  linkedSourceMediaId?: string;
  savedIndependently?: boolean;
  openBody?: (signal?: AbortSignal) => Promise<{
    size: number;
    pipeTo(sink: WritableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  }>;
}): MediaHubBackupRootInventoryItem {
  const safeId = args.id.replace(/:/g, '-');
  const bodyBlob = new Blob([args.bodyText], { type: 'image/png' });
  const thumbBlob = args.thumbnailText
    ? new Blob([args.thumbnailText], { type: 'image/png' })
    : null;
  const objects = [
    args.openBody
      ? {
          open: args.openBody,
          ref: {
            filename: `${safeId}.png`,
            mimeType: 'image/png',
            objectId: `${args.id}-body`,
            path: `Screenshots/${safeId}.png`,
            size: bodyBlob.size,
          },
        }
      : {
          blob: bodyBlob,
          ref: {
            filename: `${safeId}.png`,
            mimeType: 'image/png',
            objectId: `${args.id}-body`,
            path: `Screenshots/${safeId}.png`,
            size: bodyBlob.size,
          },
        },
    ...(thumbBlob
      ? [
          {
            blob: thumbBlob,
            ref: {
              filename: 'thumbnail.png',
              mimeType: 'image/png',
              objectId: `${args.id}-thumbnail`,
              path: `_sniptale/assets/${safeId}-thumbnail/thumbnail.png`,
              size: thumbBlob.size,
            },
          },
        ]
      : []),
  ];
  const metadata = {
    entry: {
      id: args.id,
      kind: 'image',
      filename: `${args.id}.png`,
      originalFilename: `${args.id}.png`,
      mimeType: 'image/png',
      size: bodyBlob.size,
      width: 1,
      height: 1,
      duration: null,
      createdAt: 1,
      updatedAt: 1,
      sourceUrl: null,
      sourceTitle: null,
      sourceFavicon: null,
      tags: [],
      source: { kind: 'stored-asset' },
      ...(args.linkedSourceMediaId
        ? {
            lifecycle: {
              storageClass: 'library',
              createdAt: 1,
              updatedAt: 1,
              promotedAt: 1,
            },
          }
        : {}),
    },
    originalObjectId: `${args.id}-body`,
    ...(thumbBlob
      ? {
          thumbnail: {
            objectId: `${args.id}-thumbnail`,
            createdAt: 1,
            updatedAt: 1,
            width: 1,
            height: 1,
          },
        }
      : {}),
    ...(args.linkedSourceMediaId
      ? {
          linkedSourceMediaId: args.linkedSourceMediaId,
          workspace: {
            aggregateId: args.id,
            document: encodePortableEditorDocument({
              document: createPersistedEditorDocumentFixture(
                createEditorDocumentFixture(),
                'source'
              ),
              objectsByAssetId: new Map([['source', `${args.id}-body`]]),
            }),
            createdAt: 1,
            updatedAt: 2,
            revision: 1,
            sourceTitle: null,
            sourceUrl: null,
          },
        }
      : {}),
    ...(args.savedIndependently !== undefined
      ? { savedIndependently: args.savedIndependently }
      : {}),
  };
  assertMetadataJson(metadata);
  return {
    descriptor: {
      mediaSubtype: 'library-item',
      metadataPath: `_sniptale/metadata/media/${encodeURIComponent(args.id)}.json`,
      objectCount: objects.length,
      rootId: args.id,
      rootKind: 'media',
      totalBytes: objects.reduce((sum, object) => sum + object.ref.size, 0),
    },
    summary: {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: thumbBlob ? 1 : 0,
      webSnapshotCount: 0,
    },
    load: async () => ({ metadata, objects }),
  };
}

describe('media backup v6 Library organization', () => {
  const privacy = {
    includeSourceMetadata: true,
    includeTelemetry: false,
    includeWebSnapshots: false,
  };
  const folders = [
    { tree: 'files' as const, id: 'one', name: 'Private files', parentId: null },
    { tree: 'projects' as const, id: 'two', name: 'Private projects', parentId: null },
  ];
  const libraryFolders = {
    version: 1 as const,
    scope: 'all' as const,
    folders,
    placements: [{ item: { kind: 'media' as const, id: 'image' }, folderId: 'one' }],
  };

  it.each([false, true])(
    'round-trips an archive with no roots and two empty folders (partial %s)',
    async (allowPartialLibraryBackup) => {
      const empty = { ...libraryFolders, placements: [] };
      const plan = buildMediaHubBackupExportPlanV6({ libraryFolders: empty, roots: [], privacy });
      const output = createArchiveMemorySink();
      await exportMediaHubBackupV6({ plan, sink: output.sink, allowPartialLibraryBackup });
      const inspected = await inspectMediaHubBackupV6(output.blob());
      expect(inspected.rootKeys).toEqual([]);
      expect(inspected.manifest).toMatchObject({
        layout: 'library-folders-v8',
        libraryFolders: empty,
      });
    }
  );

  it('leaves object paths flat and preserves the exact saved placement in the manifest', async () => {
    const item = portableMediaRoot({ id: 'image', bodyText: 'original' });
    const plan = buildMediaHubBackupExportPlanV6({ roots: [item], privacy, libraryFolders });
    const output = createArchiveMemorySink();
    await exportMediaHubBackupV6({ plan, sink: output.sink });
    const inspected = await inspectMediaHubBackupV6(output.blob());
    expect(inspected.manifest.libraryFolders).toEqual(libraryFolders);
    const reader = await openArchiveReader(output.blob());
    try {
      expect(await reader.entry('Screenshots/image.png')?.text()).toBe('original');
      expect(reader.entries().some((entry) => entry.path.includes('Private'))).toBe(false);
    } finally {
      await reader.close();
    }
  });

  it('refuses dangling placements before writing the manifest', async () => {
    const plan = buildMediaHubBackupExportPlanV6({ roots: [], privacy, libraryFolders });
    const output = createArchiveMemorySink();
    await expect(exportMediaHubBackupV6({ plan, sink: output.sink })).rejects.toThrow(
      'does not match'
    );
    expect(output.aborted).toBe(true);
  });

  it('removes a late omission and its private path without dropping an explicitly selected empty folder', async () => {
    const item = portableMediaRoot({
      id: 'image',
      bodyText: 'missing',
      openBody: async () => {
        throw new DOMException('Source unavailable', 'NotFoundError');
      },
    });
    const plan = buildMediaHubBackupExportPlanV6({
      roots: [item],
      privacy,
      libraryFolders: { ...libraryFolders, scope: 'selected' },
    });
    plan.explicitBranches = new Set(['two']);
    plan.explicitRootKeys = new Set(['media:library-item:image']);
    const output = createArchiveMemorySink();
    const onOmittedRoots = vi.fn();
    await exportMediaHubBackupV6({
      plan,
      sink: output.sink,
      allowPartialLibraryBackup: true,
      onOmittedRoots,
    });
    expect(onOmittedRoots).toHaveBeenCalledExactlyOnceWith(1);
    const inspected = await inspectMediaHubBackupV6(output.blob());
    expect(inspected.manifest.libraryFolders).toEqual({
      version: 1,
      scope: 'selected',
      folders: [folders[1]],
      placements: [],
    });
  });
});

describe('media backup v6 late source failure isolation', () => {
  it.each(['reopen-unavailable', 'mid-stream-truncation'] as const)(
    'isolates %s during partial library backup without leaking omitted bytes or breaking shared objects',
    async (mode) => {
      const sharedThumb = 'shared-thumbnail-bytes';
      let opens = 0;
      const unstable = portableMediaRoot({
        id: 'unstable',
        bodyText: 'UNSTABLE_SECRET_PAYLOAD_123456',
        thumbnailText: sharedThumb,
        openBody: async () => {
          opens += 1;
          if (mode === 'reopen-unavailable') {
            throw new DOMException('Source disappeared before export read.', 'NotFoundError');
          }
          return {
            size: 'UNSTABLE_SECRET_PAYLOAD_123456'.length,
            async pipeTo(sink) {
              const writer = sink.getWriter();
              await writer.write(new TextEncoder().encode('UNSTABLE_SECRET'));
              await writer.close();
            },
          };
        },
      });
      const privateOrigin = portableMediaRoot({
        id: 'private-origin',
        bodyText: 'PRIVATE_ORIGIN_SECRET_BYTES',
        savedIndependently: false,
      });
      const dependent = portableMediaRoot({
        id: 'linked-consumer',
        bodyText: 'DEPENDENT_CONSUMER_BYTES',
        linkedSourceMediaId: 'unstable',
      });
      const privateLinked = portableMediaRoot({
        id: 'private-linked',
        bodyText: 'PRIVATE_LINKED_BYTES',
        linkedSourceMediaId: 'private-origin',
        openBody: async () => {
          throw new DOMException('Linked consumer source disappeared.', 'NotFoundError');
        },
      });
      const healthy = portableMediaRoot({
        id: 'healthy',
        bodyText: 'HEALTHY_INDEPENDENT_BYTES',
        thumbnailText: sharedThumb,
      });
      const healthyTwo = portableMediaRoot({
        id: 'healthy-two',
        bodyText: 'HEALTHY_SECOND_BYTES',
        thumbnailText: sharedThumb,
      });

      const plan = buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: [unstable, privateOrigin, dependent, privateLinked, healthy, healthyTwo],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      });
      const sink = createArchiveMemorySink();
      const onOmittedRoots = vi.fn();

      await exportMediaHubBackupV6({
        plan,
        sink: sink.sink,
        allowPartialLibraryBackup: true,
        onOmittedRoots,
      });

      expect(opens).toBe(1);
      expect(onOmittedRoots).toHaveBeenCalledExactlyOnceWith(3);

      const archiveBlob = sink.blob();
      const rawText = new TextDecoder('latin1').decode(await archiveBlob.arrayBuffer());
      expect(rawText).not.toContain('UNSTABLE_SECRET');
      expect(rawText).not.toContain('PRIVATE_ORIGIN_SECRET_BYTES');
      expect(rawText).not.toContain('DEPENDENT_CONSUMER_BYTES');
      expect(rawText).not.toContain('PRIVATE_LINKED_BYTES');

      const inspection = await inspectMediaHubBackupV6(archiveBlob);
      expect(inspection.rootKeys).toEqual([
        'media:library-item:healthy',
        'media:library-item:healthy-two',
      ]);
      expect(inspection.manifest.sharedObjects).toHaveLength(1);
      expect(inspection.manifest.sharedObjects?.[0]?.path).toContain('healthy-thumbnail');

      const reader = await openArchiveReader(archiveBlob);
      try {
        expect(await reader.entry('Screenshots/healthy.png')?.text()).toBe(
          'HEALTHY_INDEPENDENT_BYTES'
        );
        expect(await reader.entry('Screenshots/healthy-two.png')?.text()).toBe(
          'HEALTHY_SECOND_BYTES'
        );
        expect(reader.entry('Screenshots/unstable.png')).toBeNull();
        expect(reader.entry('Screenshots/private-origin.png')).toBeNull();
        expect(reader.entry('Screenshots/linked-consumer.png')).toBeNull();
        expect(reader.entry('Screenshots/private-linked.png')).toBeNull();
      } finally {
        await reader.close();
      }
    }
  );

  it('keeps strict export fail-fast when allowPartialLibraryBackup is not enabled', async () => {
    const unstable = portableMediaRoot({
      id: 'unstable',
      bodyText: 'STRICT_BODY',
      openBody: async () => {
        throw new DOMException('Missing source.', 'NotFoundError');
      },
    });
    const healthy = portableMediaRoot({
      id: 'healthy',
      bodyText: 'HEALTHY_BODY',
    });
    const plan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [unstable, healthy],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const sink = createArchiveMemorySink();
    await expect(exportMediaHubBackupV6({ plan, sink: sink.sink })).rejects.toThrow(
      'Missing source.'
    );
  });

  it('preserves cancellation and real destination failures during partial library backup', async () => {
    const healthy = portableMediaRoot({ id: 'healthy', bodyText: 'HEALTHY_BYTES' });
    const aborted = new AbortController();
    const onOmittedRoots = vi.fn();
    const cancellingRoot = portableMediaRoot({
      id: 'cancelling',
      bodyText: 'CANCEL_BYTES',
      openBody: async () => {
        aborted.abort();
        throw new DOMException('Cancelled.', 'AbortError');
      },
    });
    const cancelPlan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [cancellingRoot, healthy],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    await expect(
      exportMediaHubBackupV6({
        plan: cancelPlan,
        sink: createArchiveMemorySink().sink,
        signal: aborted.signal,
        allowPartialLibraryBackup: true,
        onOmittedRoots,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onOmittedRoots).not.toHaveBeenCalled();

    const abortSink = vi.fn(async () => undefined);
    const failingSink = {
      writable: new WritableStream<Uint8Array>({
        write() {
          throw new Error('Disk full');
        },
      }),
      close: vi.fn(async () => undefined),
      abort: abortSink,
    };
    const sinkPlan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [healthy],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    await expect(
      exportMediaHubBackupV6({
        plan: sinkPlan,
        sink: failingSink,
        allowPartialLibraryBackup: true,
        onOmittedRoots,
      })
    ).rejects.toThrow('Disk full');
    expect(abortSink).toHaveBeenCalledOnce();
    expect(onOmittedRoots).not.toHaveBeenCalled();
  });

  it('keeps an explicitly selected private origin when its dependent root fails late', async () => {
    const privateOrigin = portableMediaRoot({
      id: 'explicit-origin',
      bodyText: 'EXPLICIT_ORIGIN_BYTES',
      savedIndependently: false,
    });
    const failedConsumer = portableMediaRoot({
      id: 'failed-consumer',
      bodyText: 'CONSUMER_BYTES',
      linkedSourceMediaId: 'explicit-origin',
      openBody: async () => {
        throw new DOMException('Consumer missing.', 'NotFoundError');
      },
    });
    const plan = {
      ...buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: [privateOrigin, failedConsumer],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      explicitRootKeys: new Set([
        'media:library-item:explicit-origin',
        'media:library-item:failed-consumer',
      ]),
    };
    const sink = createArchiveMemorySink();
    const onOmittedRoots = vi.fn();

    await exportMediaHubBackupV6({
      plan,
      sink: sink.sink,
      allowPartialLibraryBackup: true,
      onOmittedRoots,
    });

    expect(onOmittedRoots).toHaveBeenCalledExactlyOnceWith(1);
    const inspection = await inspectMediaHubBackupV6(sink.blob());
    expect(inspection.rootKeys).toEqual(['media:library-item:explicit-origin']);
  });

  it('eliminates unsafe second reads of a source that would fail on reopen in partial library backup', async () => {
    let opens = 0;
    const oneShot = portableMediaRoot({
      id: 'one-shot',
      bodyText: 'READ_ONCE_ONLY_BYTES',
      openBody: async () => {
        opens += 1;
        if (opens > 1) throw new Error('Source unavailable on second open.');
        return {
          size: 'READ_ONCE_ONLY_BYTES'.length,
          pipeTo: (sink, signal) =>
            new Blob(['READ_ONCE_ONLY_BYTES']).stream().pipeTo(sink, signal ? { signal } : {}),
        };
      },
    });
    const plan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [oneShot],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const sink = createArchiveMemorySink();
    const onOmittedRoots = vi.fn();

    await exportMediaHubBackupV6({
      plan,
      sink: sink.sink,
      allowPartialLibraryBackup: true,
      onOmittedRoots,
    });

    expect(opens).toBe(1);
    expect(onOmittedRoots).not.toHaveBeenCalled();
    const inspection = await inspectMediaHubBackupV6(sink.blob());
    expect(inspection.rootKeys).toEqual(['media:library-item:one-shot']);
    const reader = await openArchiveReader(sink.blob());
    try {
      expect(await reader.entry('Screenshots/one-shot.png')?.text()).toBe('READ_ONCE_ONLY_BYTES');
    } finally {
      await reader.close();
    }
  });

  it('prunes unselected Montage dependencies in selected scope and keeps shared items', async () => {
    const createMontageRoot = (args: {
      id: string;
      assets: Array<
        | { id: string; kind: 'recording'; recordingId: string }
        | { id: string; kind: 'library-asset'; mediaId: string }
      >;
      scenarioProjectIds?: string[];
      openThumbnail?: () => Promise<never>;
    }): MediaHubBackupRootInventoryItem => {
      const entry = createVideoProjectEntry({ id: args.id });
      const {
        history: _h,
        historyPublicationId: _hp,
        ...portableEntry
      } = entry as typeof entry & {
        history?: unknown;
        historyPublicationId?: unknown;
      };
      portableEntry.project = {
        ...entry.project,
        assets: args.assets.map((asset) =>
          asset.kind === 'recording'
            ? {
                id: asset.id,
                name: `${asset.id}.webm`,
                type: 'VIDEO' as const,
                createdAt: 1,
                metadata: {
                  audioPeaks: null,
                  duration: 2,
                  hasAudio: false,
                  height: 720,
                  mimeType: 'video/webm',
                  size: 100,
                  width: 1280,
                },
                source: { kind: 'recording' as const, recordingId: asset.recordingId },
              }
            : {
                id: asset.id,
                name: `${asset.id}.png`,
                type: 'IMAGE' as const,
                createdAt: 1,
                metadata: {
                  audioPeaks: null,
                  duration: 2,
                  hasAudio: false,
                  height: 720,
                  mimeType: 'image/png',
                  size: 100,
                  width: 1280,
                },
                source: { kind: 'library-asset' as const, mediaId: asset.mediaId },
              }
        ),
      };
      const thumbBlob = new Blob([`${args.id}-thumb`], { type: 'image/png' });
      const metadata = {
        entry: {
          ...portableEntry,
          project: encodePortableVideoProjectAssetRefs(portableEntry.project),
        },
        projectAssets: [],
        projectExports: [],
        thumbnail: {
          objectId: `${args.id}-thumbnail`,
          createdAt: 1,
          updatedAt: 1,
          width: 1,
          height: 1,
        },
        ...(args.scenarioProjectIds?.length
          ? {
              history: {
                snapshots: [],
                sources: args.scenarioProjectIds.map((id) => ({
                  kind: 'scenario-project' as const,
                  id,
                })),
              },
            }
          : {}),
      };
      assertMetadataJson(metadata);
      return {
        descriptor: {
          metadataPath: `_sniptale/metadata/video-projects/${args.id}.json`,
          objectCount: 1,
          rootId: args.id,
          rootKind: 'video-project',
          totalBytes: thumbBlob.size,
        },
        summary: {
          draftCount: 0,
          recordingCount: 0,
          sourceMetadataCount: 0,
          telemetryCount: 0,
          thumbnailCount: 1,
          webSnapshotCount: 0,
        },
        load: async () => ({
          metadata,
          objects: [
            {
              ...(args.openThumbnail ? { open: args.openThumbnail } : { blob: thumbBlob }),
              ref: {
                objectId: `${args.id}-thumbnail`,
                filename: 'thumbnail.png',
                path: `_sniptale/assets/${args.id}-thumbnail/thumbnail.png`,
                mimeType: 'image/png',
                size: thumbBlob.size,
              },
            },
          ],
        }),
      };
    };

    const createScenarioRoot = (id: string, bodyText: string): MediaHubBackupRootInventoryItem => {
      const project = createGuideProject(id, id, 1);
      const thumbBlob = new Blob([bodyText], { type: 'image/png' });
      const metadata = {
        entry: encodePortableScenarioProjectEntry({
          id,
          project,
          createdAt: 1,
          updatedAt: 1,
          workspaceRevision: 1,
          lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
        }),
        assets: [],
        exports: [],
        exportThumbnails: [],
        stepDocuments: [],
        thumbnail: {
          objectId: `${id}-thumbnail`,
          createdAt: 1,
          updatedAt: 1,
          width: 1,
          height: 1,
        },
      };
      assertMetadataJson(metadata);
      return {
        descriptor: {
          metadataPath: `_sniptale/metadata/scenario-projects/${id}.json`,
          objectCount: 1,
          rootId: id,
          rootKind: 'scenario-project',
          totalBytes: thumbBlob.size,
        },
        summary: {
          draftCount: 0,
          recordingCount: 0,
          sourceMetadataCount: 0,
          telemetryCount: 0,
          thumbnailCount: 1,
          webSnapshotCount: 0,
        },
        load: async () => ({
          metadata,
          objects: [
            {
              blob: thumbBlob,
              ref: {
                objectId: `${id}-thumbnail`,
                filename: 'thumbnail.png',
                path: `_sniptale/assets/${id}-thumbnail/thumbnail.png`,
                mimeType: 'image/png',
                size: thumbBlob.size,
              },
            },
          ],
        }),
      };
    };

    const makeRoots = () => [
      portableMediaRoot({
        id: 'recording:rec-only-fail',
        bodyText: 'UNSELECTED_RECORDING_BYTES',
        savedIndependently: true,
      }),
      portableMediaRoot({
        id: 'shared-dep',
        bodyText: 'LIVE_SHARED_DEPENDENCY_BYTES',
        savedIndependently: true,
      }),
      portableMediaRoot({
        id: 'healthy-shot',
        bodyText: 'HEALTHY_SELECTED_SHOT_BYTES',
        savedIndependently: true,
      }),
      createScenarioRoot('scenario-only-fail', 'UNSELECTED_SCENARIO_BYTES'),
      createMontageRoot({
        id: 'montage-fail',
        assets: [
          { id: 'a-rec', kind: 'recording', recordingId: 'rec-only-fail' },
          { id: 'a-shared', kind: 'library-asset', mediaId: 'shared-dep' },
        ],
        scenarioProjectIds: ['scenario-only-fail'],
        openThumbnail: async () => {
          throw new DOMException('Montage source disappeared.', 'NotFoundError');
        },
      }),
      createMontageRoot({
        id: 'montage-ok',
        assets: [{ id: 'a-shared-ok', kind: 'library-asset', mediaId: 'shared-dep' }],
      }),
    ];

    // Selected-files mode: only explicitly selected roots seed survival.
    const selectedPlan = {
      ...buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: makeRoots(),
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      explicitRootKeys: new Set([
        'video-project:montage-fail',
        'video-project:montage-ok',
        'media:library-item:healthy-shot',
      ]),
    };
    const selectedSink = createArchiveMemorySink();
    const selectedOmitted = vi.fn();
    await exportMediaHubBackupV6({
      plan: selectedPlan,
      sink: selectedSink.sink,
      allowPartialLibraryBackup: true,
      onOmittedRoots: selectedOmitted,
    });
    expect(selectedOmitted).toHaveBeenCalledExactlyOnceWith(1);
    const selectedInspection = await inspectMediaHubBackupV6(selectedSink.blob());
    expect(selectedInspection.rootKeys).toEqual([
      'media:library-item:shared-dep',
      'media:library-item:healthy-shot',
      'video-project:montage-ok',
    ]);
    const selectedRaw = new TextDecoder('latin1').decode(await selectedSink.blob().arrayBuffer());
    expect(selectedRaw).not.toContain('UNSELECTED_RECORDING_BYTES');
    expect(selectedRaw).not.toContain('UNSELECTED_SCENARIO_BYTES');

    // Full Library mode: independent recording and Scenario still survive when Montage fails.
    const fullPlan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: makeRoots(),
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const fullSink = createArchiveMemorySink();
    const fullOmitted = vi.fn();
    await exportMediaHubBackupV6({
      plan: fullPlan,
      sink: fullSink.sink,
      allowPartialLibraryBackup: true,
      onOmittedRoots: fullOmitted,
    });
    expect(fullOmitted).toHaveBeenCalledExactlyOnceWith(1);
    const fullInspection = await inspectMediaHubBackupV6(fullSink.blob());
    expect(fullInspection.rootKeys).toEqual([
      'media:library-item:recording:rec-only-fail',
      'media:library-item:shared-dep',
      'media:library-item:healthy-shot',
      'scenario-project:scenario-only-fail',
      'video-project:montage-ok',
    ]);
  });
});
