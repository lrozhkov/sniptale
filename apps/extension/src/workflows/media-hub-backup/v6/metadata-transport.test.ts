import { readArchiveRootObjectSource } from './object-source.test-support';
import { encodePortableTour, decodePortableTour } from './root-codecs/scenario-tour';
import {
  createTourDocument,
  createTourImageSlide,
} from '../../../features/scenario/project/public';
import { expect, it } from 'vitest';
import {
  createArchivePathAllocator,
  openArchiveReader,
} from '../../../composition/archive-transfer';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { encodePortableReviewAssetRefs } from '../../../composition/persistence/review-workspaces/asset-refs';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewTimelineDeleteOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { prepareVideoReviewRestore } from '../../../composition/persistence/review-workspaces/backup-restore';
import { createVideoProjectEntryWithMediaClip } from '../../../composition/persistence/projects/index.test-support';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../../../composition/persistence/document-assets/test-support';
import {
  encodePortableEditorDocument,
  decodePortableEditorDocument,
} from './root-codecs/editor-document';
import {
  encodePortableVideoProjectAssetRefs,
  parsePortableVideoProjectMetadata,
} from './root-codecs/projects';
import { parsePortableMediaMetadata } from './root-codecs/media';
import { assertMetadataJson, parseRootEnvelope, parseArchiveRootDescriptor } from './codec';
import {
  buildMediaHubBackupExportPlanV6,
  exportMediaHubBackupV6,
  type MediaHubBackupRootInventoryItem,
} from './export';
import { decodeBackupMetadata, encodeBackupMetadata } from './metadata-transport';
import { decodeBackupHeader, encodeBackupHeader, mapBackupHeaders } from './header-transport';
import { inspectMediaHubBackupV6 } from './inspect';
import { MAX_ROOT_METADATA_BYTES, MAX_EXPANDED_ROOT_METADATA_BYTES } from './contracts';

const favicon =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlH0H8AAAAASUVORK5CYII=';
const header = {
  ...DEFAULT_WINDOW_HEADER,
  faviconEnabled: true,
  faviconSource: 'file' as const,
  faviconDataUrl: favicon,
};

it('transports only sequence header slots including both history sides and saved cut styles', () => {
  const decorated = () => ({
    appearance: { windowHeader: { ...header, scaleMode: 'original' } },
  });
  const style = () => ({ ...decorated(), id: 'style' });
  const clip = () => ({ ...decorated(), cut: { saved: { styles: [style()] } } });
  const track = () => ({ ...decorated(), clips: [clip()], styles: [style()] });
  const change = {
    removed: [track()],
    added: [track()],
    updates: [
      {
        properties: { before: [decorated()], after: [decorated()] },
        clips: { before: [clip()], after: [clip()] },
        styles: { before: [style()], after: [{ appearance: { windowHeader: null } }] },
      },
    ],
  };
  const metadata = {
    videoReview: {
      workspace: {
        baseline: { sequence: { tracks: [track()] } },
        history: [{ target: 'sequence', change }],
      },
    },
  };
  assertMetadataJson(metadata);
  const descriptor = inventory(recordingMetadata()).descriptor;
  const encoded = mapBackupHeaders(metadata, descriptor, (value) =>
    encodeBackupHeader(value, () => 'icon')
  );
  expect(JSON.stringify(encoded)).not.toContain('faviconDataUrl');
  expect(JSON.stringify(encoded).match(/faviconObjectId/g)).toHaveLength(19);
  expect(() =>
    mapBackupHeaders(encoded, descriptor, (value) => decodeBackupHeader(value, new Map()), 'read')
  ).toThrow();
  const images = new Map([['icon', favicon]]);
  expect(
    mapBackupHeaders(encoded, descriptor, (value) => decodeBackupHeader(value, images), 'read')
  ).toEqual(metadata);
});

function recordingMetadata(text = 'data: ordinary text', count = 1) {
  return {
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
    originalObjectId: 'original',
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
        history: Array.from({ length: count }, (_, index) => ({
          id: `op-${index}`,
          at: 1,
          target: 'annotation',
          before: null,
          after: { id: `annotation-${index}`, text, anchor: { kind: 'point', time: 1 } },
        })),
        advanced: { ...createQuickEditAdvancedState(), windowHeader: header },
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    },
  };
}

function inventory(
  metadata: unknown,
  rootKind: 'media' | 'video-project' = 'media',
  rootId = 'recording:one'
): MediaHubBackupRootInventoryItem {
  assertMetadataJson(metadata);
  const paths = createArchivePathAllocator();
  const blob = new Blob(['source'], { type: 'video/webm' });
  const profile = rootKind === 'media' ? 'media' : 'video-projects';
  return {
    descriptor: parseArchiveRootDescriptor({
      rootKind,
      ...(rootKind === 'media' ? { mediaSubtype: 'library-item' as const } : {}),
      rootId,
      metadataPath: `_sniptale/metadata/${profile}/${encodeURIComponent(rootId)}.json`,
      objectCount: 1,
      totalBytes: blob.size,
    }),
    load: async () => ({
      metadata,
      objects: [
        {
          blob,
          ref: {
            objectId: 'original',
            path: paths.reserve(['Recordings', 'source.webm']),
            filename: 'source.webm',
            mimeType: blob.type,
            size: blob.size,
          },
        },
      ],
    }),
    summary: {
      draftCount: 0,
      recordingCount: 1,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 0,
      webSnapshotCount: 0,
    },
  };
}

async function roundtrip(item: MediaHubBackupRootInventoryItem) {
  const output = createArchiveMemorySink();
  await exportMediaHubBackupV6({
    plan: buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v2',
      roots: [item],
      privacy: { includeSourceMetadata: true, includeTelemetry: false, includeWebSnapshots: false },
    }),
    sink: output.sink,
  });
  const inspection = await inspectMediaHubBackupV6(output.blob());
  const reader = await openArchiveReader(output.blob());
  try {
    const descriptor = inspection.descriptors[0]!;
    const raw = parseRootEnvelope(JSON.parse(await reader.entry(descriptor.metadataPath)!.text()));
    const decoded = await decodeBackupMetadata(reader, raw);
    return { raw, ...decoded };
  } finally {
    await reader.close();
  }
}

it.each([
  'data: описание URL',
  'blob: пример ссылки',
  'Qk ordinary text',
  'iVBORw0KGgo is a PNG signature',
  'A'.repeat(64) + '+/=',
])(
  'preserves authored annotation text literally after canonical read and redo: %s',
  async (text) => {
    const { envelope, raw } = await roundtrip(inventory(recordingMetadata(text)));
    expect(JSON.stringify(raw.metadata)).not.toContain('data:');
    expect(envelope.objects.map((object) => object.objectId)).toEqual(['original']);
    const review = parsePortableMediaMetadata(envelope.metadata).videoReview!;
    const restored = prepareVideoReviewRestore({
      review,
      sourceAggregateId: 'recording:one',
      targetAggregateId: 'recording:new',
      sourceAssetId: 'restored-source',
    });
    expect(restored.workspace.cursor).toBe(0);
    const redo = replayReviewHistory(restored.workspace.history, 1, restored.workspace.source);
    expect(redo.annotations[0]?.text).toBe(text);
    expect(
      replayReviewHistory(restored.workspace.history, 0, restored.workspace.source).annotations
    ).toEqual([]);
    expect(restored.workspace.advanced.windowHeader?.faviconDataUrl).toBe(favicon);
  }
);

it('roundtrips valid Cyrillic redo history above the old 4 MiB root limit without truncation', async () => {
  const text = 'я'.repeat(50_000);
  const input = recordingMetadata(text, 50);
  expect(new TextEncoder().encode(JSON.stringify(input)).byteLength).toBeGreaterThan(
    MAX_ROOT_METADATA_BYTES
  );
  const { envelope, expandedBytes } = await roundtrip(inventory(input));
  const review = parsePortableMediaMetadata(envelope.metadata).videoReview!;
  expect(review.workspace.history).toHaveLength(50);
  expect(review.workspace.cursor).toBe(0);
  expect(
    replayReviewHistory(review.workspace.history, 50, review.workspace.source).annotations[49]?.text
  ).toBe(text);
  expect(expandedBytes).toBeGreaterThan(MAX_ROOT_METADATA_BYTES);
});

it('preserves an opaque large recovery payload without parsing arbitrary legacy fields', async () => {
  const input = recordingMetadata();
  const recoveryV1 = JSON.stringify({
    legacyText: 'data: ' + 'я'.repeat(600_000),
    faviconDataUrl: favicon,
  });
  const metadata = {
    ...input,
    videoReview: {
      ...input.videoReview,
      workspace: {
        ...input.videoReview.workspace,
        advanced: { ...input.videoReview.workspace.advanced, recoveryV1 },
      },
    },
  };
  const { envelope } = await roundtrip(inventory(metadata));
  expect(
    parsePortableMediaMetadata(envelope.metadata).videoReview?.workspace.advanced.recoveryV1
  ).toBe(recoveryV1);
});

it('preserves serialized Canvas above 1 MiB and rejects resource URLs at the document owner', async () => {
  const document = createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source');
  const text = 'data: ' + 'я'.repeat(600_000);
  document.canvasJson = JSON.stringify({ objects: [{ type: 'textbox', text }] });
  const portable = encodePortableEditorDocument({
    document,
    objectsByAssetId: new Map([['source', 'original']]),
  });
  const input = recordingMetadata();
  const { videoReview: _review, recording: _recording, ...rest } = input;
  const metadata = {
    ...rest,
    entry: {
      ...rest.entry,
      id: 'image',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'stored-asset' },
    },
    workspace: { aggregateId: 'image', document: portable, createdAt: 1, updatedAt: 1 },
  };
  const { envelope } = await roundtrip(inventory(metadata, 'media', 'image'));
  const parsed = parsePortableMediaMetadata(envelope.metadata);
  const restored = decodePortableEditorDocument({
    document: parsed.workspace!.document,
    assetsByObjectId: new Map([['original', 'restored-source']]),
  });
  expect(JSON.parse(restored.canvasJson).objects[0].text).toBe(text);
  expect(() =>
    encodePortableEditorDocument({
      document: {
        ...document,
        canvasJson: JSON.stringify({ objects: [{ src: 'data:image/png;base64,AAAA' }] }),
      },
      objectsByAssetId: new Map([['source', 'original']]),
    })
  ).toThrow('invalid');
});

it('externalizes and restores authored montage clip headers', async () => {
  const base = createVideoProjectEntryWithMediaClip({ id: 'p' });
  const clip = base.project.clips[0]!;
  const metadata = {
    entry: {
      ...base,
      id: 'p',
      project: encodePortableVideoProjectAssetRefs({
        ...base.project,
        id: 'p',
        version: 61,
        clips: [
          {
            ...clip,
            windowHeader: header,
            sourceStyles: [
              { id: 'one', start: 0, end: 0.25, windowHeader: altHeader },
              { id: 'off', start: 0.25, end: 0.5, windowHeader: null },
            ],
            disabledFreezes: [
              {
                id: 'pause',
                sourceTime: 0,
                duration: 1,
                frameTime: 0,
                frameDuration: 0.04,
                sourceStyles: [{ id: 'held', start: 0, end: 1, windowHeader: altHeader }],
              },
            ],
          },
        ],
      }),
    },
    projectAssets: [
      {
        entry: { id: 'project-asset-1', mimeType: 'video/webm', createdAt: 1, size: 6 },
        filename: 'source.webm',
        objectId: 'original',
      },
    ],
    projectExports: [],
  };
  const { envelope, raw } = await roundtrip(inventory(metadata, 'video-project', 'p'));
  expect(raw.metadata).toMatchObject({
    faviconObjectIds: [expect.any(String), expect.any(String)],
  });
  const restored = parsePortableVideoProjectMetadata(envelope.metadata).entry.project.clips[0];
  expect(restored).toHaveProperty('windowHeader.faviconDataUrl', favicon);
  expect(restored).toHaveProperty('sourceStyles.0.windowHeader.faviconDataUrl', faviconAlt);
  expect(restored).toHaveProperty('sourceStyles.1.windowHeader', null);
  expect(restored).toHaveProperty(
    'disabledFreezes.0.sourceStyles.0.windowHeader.faviconDataUrl',
    faviconAlt
  );
});

it('rejects non-JSON structures and excessive decoded depth independently of authored strings', () => {
  expect(() => assertMetadataJson({ assetId: 'local' })).toThrow('local asset ID');
  expect(() => assertMetadataJson({ number: Infinity })).toThrow('portable JSON');
  let nested: unknown = 'text';
  for (let depth = 0; depth < 66; depth++) nested = [nested];
  expect(() => assertMetadataJson(nested)).toThrow('nesting');
});

it('aborts the direct sink if v2 domain preparation fails before writing any root', async () => {
  const metadata = recordingMetadata();
  metadata.videoReview.workspace.source.size = 7;
  const output = createArchiveMemorySink();
  await expect(
    exportMediaHubBackupV6({
      plan: buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v2',
        roots: [inventory(metadata)],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      sink: output.sink,
    })
  ).rejects.toMatchObject({ reason: 'metadata-invalid', phase: 'encode' });
  expect(output.aborted).toBe(true);
});

it('rejects duplicate, foreign and wrong-MIME transport references before staging', async () => {
  const encoded = await encodeBackupMetadata(inventory(recordingMetadata()), 1);
  const payload = await encoded.item.load();
  const base = {
    descriptor: encoded.item.descriptor,
    metadata: payload.metadata,
    objects: payload.objects.map((object) => object.ref),
  };
  const reader = {
    entry: (path: string) => {
      const object = payload.objects.find((item) => item.ref.path === path);
      return object
        ? {
            path,
            size: object.ref.size,
            compressedSize: object.ref.size,
            crc32: 0,
            directory: false,
            text: async () => (await readArchiveRootObjectSource(object)).text(),
            pipeTo: async (destination: WritableStream<Uint8Array>) =>
              (await readArchiveRootObjectSource(object)).stream().pipeTo(destination),
          }
        : null;
    },
    entries: () => [],
    close: async () => {},
  };
  if (
    typeof payload.metadata !== 'object' ||
    payload.metadata === null ||
    Array.isArray(payload.metadata)
  )
    throw new Error('Missing fixture transport');
  const id = payload.metadata['payloadObjectId'];
  await expect(
    decodeBackupMetadata(reader, {
      ...base,
      metadata: { payloadObjectId: id!, faviconObjectIds: [id!] },
    })
  ).rejects.toMatchObject({ reason: 'resource-invalid' });
  await expect(
    decodeBackupMetadata(reader, {
      ...base,
      metadata: { payloadObjectId: 'foreign', faviconObjectIds: [] },
    })
  ).rejects.toMatchObject({ reason: 'resource-invalid' });
  await expect(
    decodeBackupMetadata(reader, {
      ...base,
      objects: base.objects.map((object) => ({ ...object, mimeType: 'text/plain' })),
    })
  ).rejects.toMatchObject({ reason: 'resource-invalid' });
  await expect(
    decodeBackupMetadata(reader, {
      ...base,
      objects: base.objects.map((object) =>
        object.objectId === id ? { ...object, size: MAX_EXPANDED_ROOT_METADATA_BYTES + 1 } : object
      ),
    })
  ).rejects.toMatchObject({
    reason: 'metadata-budget',
    metrics: { limit: MAX_EXPANDED_ROOT_METADATA_BYTES },
  });
  const abort = new AbortController();
  abort.abort();
  await expect(decodeBackupMetadata(reader, base, abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  for (const [index, object] of payload.objects.entries()) {
    if (object.ref.mimeType === 'image/png')
      payload.objects[index] = {
        ref: object.ref,
        blob: new Blob(['x'.repeat(object.ref.size)], { type: 'image/png' }),
      };
  }
  await expect(decodeBackupMetadata(reader, base)).rejects.toMatchObject({
    reason: 'resource-invalid',
    resourceRole: 'favicon',
  });
});

it('round trips PCM profiles and retained WAV take refs through ZIP metadata, redo and restore remapping', async () => {
  const metadata = recordingMetadata();
  const profile = { modelId: 'pcm-model', voiceId: 'voice', responseFormat: 'pcm' as const };
  const before = reviewAdvancedContentBaseline(metadata.videoReview.workspace.advanced);
  const clip = {
    id: 'voice',
    assetId: 'project-asset:voice',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    textSnapshot: {
      kind: 'ai' as const,
      textId: 'text',
      revision: 0,
      timingRevision: 0,
      text: 'PCM fixture',
      start: 0,
      end: 1,
      timeDomain: 'result' as const,
      profile,
    },
  };
  const after = { ...before, audio: { ...before.audio, voiceover: [clip] } };
  const review = encodePortableReviewAssetRefs({
    ...metadata.videoReview,
    workspace: {
      ...metadata.videoReview.workspace,
      history: [{ id: 'pcm-apply', at: 1, target: 'advancedContent', before, after }],
      cursor: 0,
    },
  });
  const wav = new Blob(
    [
      Uint8Array.from(
        Buffer.from(
          '52494646a4bb000057415645666d74201000000001000100c05d000080bb0000020010006461746180bb0000',
          'hex'
        )
      ),
      new Uint8Array(48_000),
    ],
    { type: 'audio/wav' }
  );
  const portable = {
    ...metadata,
    videoReview: review,
    reviewAssets: [
      {
        entry: { id: 'voice', mimeType: 'audio/wav', createdAt: 1, size: wav.size },
        filename: 'voice.wav',
        objectId: 'voice',
      },
    ],
  };
  const item = inventory(portable);
  const load = item.load;
  item.descriptor = {
    ...item.descriptor,
    objectCount: 2,
    totalBytes: item.descriptor.totalBytes + wav.size,
  };
  item.load = async () => {
    const loaded = await load();
    return {
      ...loaded,
      objects: [
        ...loaded.objects,
        {
          blob: wav,
          ref: {
            objectId: 'voice',
            path: 'Recordings/voice.wav',
            filename: 'voice.wav',
            mimeType: wav.type,
            size: wav.size,
          },
        },
      ],
    };
  };
  const { envelope } = await roundtrip(item);
  const parsed = parsePortableMediaMetadata(envelope.metadata);
  expect(parsed.reviewAssets?.[0]).toMatchObject({
    filename: 'voice.wav',
    entry: { mimeType: 'audio/wav' },
  });
  const restored = prepareVideoReviewRestore({
    review: parsed.videoReview!,
    sourceAggregateId: 'recording:one',
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'restored-source',
    assetIdMap: new Map([['voice', 'restored-voice']]),
  });
  const undo = replayReviewHistory(
    restored.workspace.history,
    0,
    restored.workspace.source,
    reviewAdvancedContentBaseline(restored.workspace.advanced)
  );
  const redo = replayReviewHistory(
    restored.workspace.history,
    1,
    restored.workspace.source,
    reviewAdvancedContentBaseline(restored.workspace.advanced)
  );
  expect(undo.advancedContent.audio.voiceover).toHaveLength(0);
  expect(redo.advancedContent.audio.voiceover[0]).toMatchObject({
    assetId: 'project-asset:restored-voice',
    textSnapshot: { profile },
  });
});

it('roundtrips Scenario window PNG and placement through canonical portable tour JSON', () => {
  const tour = createTourDocument();
  tour.stage.windowHeader = { ...header };
  const slide = createTourImageSlide('image');
  slide.image = {
    assetId: 'source',
    editDocumentId: null,
    galleryAssetId: null,
    width: 1600,
    height: 900,
    alt: '',
    source: { kind: 'import', filename: 'source.png' },
  };
  slide.imagePlacement = { center: { x: 0.3, y: 0.7 }, zoom: 2 };
  tour.slides = [slide];
  const before = structuredClone(tour);
  const portable = JSON.parse(JSON.stringify(encodePortableTour(tour)));
  const restored = decodePortableTour(portable, {
    assetIds: new Map([['source', 'restored']]),
    documentIds: new Map(),
    rootIdMap: {},
  });
  expect(restored.stage.windowHeader).toEqual(header);
  expect(restored.stage.windowHeader?.faviconDataUrl).toBe(favicon);
  const result = restored.slides[0]!;
  if (result.kind !== 'image') throw new Error('Expected restored image');
  expect(result.imagePlacement).toEqual(slide.imagePlacement);
  expect(result.image?.assetId).toBe('restored');
  expect(tour).toEqual(before);
});

it('retains stored 4 crop and every original, color and mask reference through metadata transport', async () => {
  const document = {
    ...createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source'),
    version: 4 as const,
  };
  document.canvasJson = JSON.stringify({
    objects: [
      {
        sniptaleRasterOriginalData: 'sniptale-asset:source',
        sniptaleRasterColorData: 'sniptale-asset:source',
        sniptaleRasterVisibilityData: 'sniptale-asset:source',
        sniptaleRasterKeyData: 'sniptale-asset:source',
        sniptaleRasterState: {
          version: 1,
          width: 8,
          height: 6,
          crop: { x: 2, y: 1, width: 4, height: 3 },
        },
        cropX: 2,
        cropY: 1,
        width: 4,
        height: 3,
      },
    ],
  });
  const portable = encodePortableEditorDocument({
    document,
    objectsByAssetId: new Map([['source', 'original']]),
  });
  const { videoReview: _review, recording: _recording, ...rest } = recordingMetadata();
  const metadata = {
    ...rest,
    entry: { ...rest.entry, id: 'image', kind: 'image', source: { kind: 'stored-asset' } },
    workspace: { aggregateId: 'image', document: portable, createdAt: 1, updatedAt: 1 },
  };
  const { envelope } = await roundtrip(inventory(metadata, 'media', 'image'));
  const parsed = parsePortableMediaMetadata(envelope.metadata);
  const restored = decodePortableEditorDocument({
    document: parsed.workspace!.document,
    assetsByObjectId: new Map([['original', 'source']]),
  });
  expect(restored).toEqual(document);
  expect(envelope.objects.map(({ objectId }) => objectId)).toEqual(['original']);
});

const faviconAlt =
  'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const altHeader = {
  ...DEFAULT_WINDOW_HEADER,
  faviconEnabled: true,
  faviconSource: 'site' as const,
  faviconDataUrl: faviconAlt,
};

function sourceStyle(
  id: string,
  start: number,
  end: number,
  windowHeader: typeof header | typeof altHeader = header
) {
  return {
    id,
    start,
    end,
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
    background: { enabled: false as const },
    windowHeader,
  };
}

it('roundtrips one PNG per Style favicon across advanced, history, and nested reviews', async () => {
  const base = recordingMetadata();
  const advanced = {
    ...createQuickEditAdvancedState(),
    windowHeader: header,
    sourceStyles: [sourceStyle('style-1', 0, 1, header), sourceStyle('style-2', 1, 2, altHeader)],
    webcam: createQuickEditWebcam(
      'project-asset:nested',
      { width: 640, height: 360 },
      { width: 640, height: 360 }
    ),
  };
  const before = reviewAdvancedContentBaseline(advanced);
  const after = {
    ...before,
    sourceStyles: [sourceStyle('style-1', 0, 1, altHeader), sourceStyle('style-2', 1, 2, header)],
  };
  const nestedAdvanced = {
    ...createQuickEditAdvancedState(),
    sourceStyles: [sourceStyle('nested-1', 0, 1, altHeader)],
  };
  const nestedBefore = reviewAdvancedContentBaseline(nestedAdvanced);
  const nestedAfter = {
    ...nestedBefore,
    sourceStyles: [sourceStyle('nested-1', 0, 1, header)],
  };
  const nestedBlob = new Blob(['nested'], { type: 'video/webm' });
  const metadata = {
    ...base,
    videoReview: encodePortableReviewAssetRefs({
      workspace: {
        ...base.videoReview.workspace,
        formatVersion: 2 as const,
        baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: before },
        history: [{ id: 'style-op', at: 1, target: 'advancedContent' as const, before, after }],
        cursor: 0,
        advanced,
      },
      draft: null,
    }),
    reviewAssets: [
      {
        entry: { id: 'nested', mimeType: 'video/webm', createdAt: 1, size: nestedBlob.size },
        filename: 'nested.webm',
        objectId: 'nested-video',
        publishToLibrary: false,
        videoReview: {
          workspace: {
            aggregateId: 'project-asset:nested',
            formatVersion: 2 as const,
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: nestedBefore,
            },
            source: {
              duration: 2,
              width: 640,
              height: 360,
              size: nestedBlob.size,
              mimeType: 'video/webm',
            },
            revision: 1,
            cursor: 0,
            history: [
              {
                id: 'nested-op',
                at: 1,
                target: 'advancedContent' as const,
                before: nestedBefore,
                after: nestedAfter,
              },
            ],
            advanced: nestedAdvanced,
            createdAt: 1,
            updatedAt: 1,
          },
          draft: null,
        },
      },
    ],
  };
  const item = inventory(metadata);
  const load = item.load;
  item.descriptor = {
    ...item.descriptor,
    objectCount: 2,
    totalBytes: item.descriptor.totalBytes + nestedBlob.size,
  };
  item.load = async () => {
    const loaded = await load();
    return {
      ...loaded,
      objects: [
        ...loaded.objects,
        {
          blob: nestedBlob,
          ref: {
            objectId: 'nested-video',
            path: 'Recordings/nested.webm',
            filename: 'nested.webm',
            mimeType: nestedBlob.type,
            size: nestedBlob.size,
          },
        },
      ],
    };
  };
  const { raw, envelope } = await roundtrip(item);
  expect(raw.metadata).toMatchObject({
    faviconObjectIds: [expect.any(String), expect.any(String)],
  });
  expect(raw.objects.filter((object) => object.mimeType === 'image/png')).toHaveLength(2);
  expect(envelope.objects.map((object) => object.objectId)).toEqual(['original', 'nested-video']);
  const parsed = parsePortableMediaMetadata(envelope.metadata);
  const review = parsed.videoReview!;
  expect(review.workspace.advanced.windowHeader?.faviconDataUrl).toBe(favicon);
  expect(review.workspace.advanced.sourceStyles?.[0]?.windowHeader?.faviconDataUrl).toBe(favicon);
  expect(review.workspace.advanced.sourceStyles?.[1]?.windowHeader?.faviconDataUrl).toBe(
    faviconAlt
  );
  expect(
    review.workspace.baseline?.advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl
  ).toBe(favicon);
  expect(
    review.workspace.baseline?.advancedContent.sourceStyles?.[1]?.windowHeader?.faviconDataUrl
  ).toBe(faviconAlt);
  const redo = replayReviewHistory(
    review.workspace.history,
    1,
    review.workspace.source,
    review.workspace.baseline
  );
  expect(redo.advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl).toBe(faviconAlt);
  expect(redo.advancedContent.sourceStyles?.[1]?.windowHeader?.faviconDataUrl).toBe(favicon);
  const nested = parsed.reviewAssets?.[0]?.videoReview;
  if (!nested) throw new Error('Restored review asset has no Quick Edit.');
  expect(nested.workspace.advanced.sourceStyles?.[0]?.windowHeader?.faviconDataUrl).toBe(
    faviconAlt
  );
  expect(
    nested.workspace.baseline?.advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl
  ).toBe(faviconAlt);
  const nestedRedo = replayReviewHistory(
    nested.workspace.history,
    1,
    nested.workspace.source,
    nested.workspace.baseline
  );
  expect(nestedRedo.advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl).toBe(favicon);
});

it('roundtrips Style favicons in video project asset and export reviews', async () => {
  const base = createVideoProjectEntryWithMediaClip({ id: 'p' });
  const clip = base.project.clips[0]!;
  const exportBlob = new Blob(['export'], { type: 'video/webm' });
  const exportAdvanced = {
    ...createQuickEditAdvancedState(),
    sourceStyles: [sourceStyle('export-style', 0, 1, altHeader)],
  };
  const exportBefore = reviewAdvancedContentBaseline(exportAdvanced);
  const exportAfter = {
    ...exportBefore,
    sourceStyles: [sourceStyle('export-style', 0, 1, header)],
  };
  const metadata = {
    entry: {
      ...base,
      id: 'p',
      project: encodePortableVideoProjectAssetRefs({
        ...base.project,
        id: 'p',
        version: 61,
        clips: [
          {
            ...clip,
            windowHeader: header,
            sourceStyles: [
              { id: 'one', start: 0, end: 0.25, windowHeader: altHeader },
              { id: 'off', start: 0.25, end: 0.5, windowHeader: null },
            ],
            disabledFreezes: [
              {
                id: 'pause',
                sourceTime: 0,
                duration: 1,
                frameTime: 0,
                frameDuration: 0.04,
                sourceStyles: [{ id: 'held', start: 0, end: 1, windowHeader: altHeader }],
              },
            ],
          },
        ],
      }),
    },
    projectAssets: [
      {
        entry: { id: 'project-asset-1', mimeType: 'video/webm', createdAt: 1, size: 6 },
        filename: 'source.webm',
        objectId: 'original',
        videoReview: {
          workspace: {
            aggregateId: 'project-asset:project-asset-1',
            formatVersion: 1 as const,
            source: { duration: 2, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
            revision: 1,
            cursor: 0,
            history: [],
            advanced: {
              ...createQuickEditAdvancedState(),
              sourceStyles: [sourceStyle('asset-style', 0, 1, header)],
            },
            createdAt: 1,
            updatedAt: 1,
          },
          draft: null,
        },
      },
    ],
    projectExports: [
      {
        entry: {
          id: 'export-1',
          projectId: 'p',
          filename: 'export.webm',
          mimeType: 'video/webm',
          size: exportBlob.size,
          createdAt: 1,
          duration: 2,
        },
        objectId: 'export-obj',
        videoReview: {
          workspace: {
            aggregateId: 'export:export-1',
            formatVersion: 2 as const,
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: exportBefore,
            },
            source: {
              duration: 2,
              width: 640,
              height: 360,
              size: exportBlob.size,
              mimeType: 'video/webm',
            },
            revision: 1,
            cursor: 0,
            history: [
              {
                id: 'export-op',
                at: 1,
                target: 'advancedContent' as const,
                before: exportBefore,
                after: exportAfter,
              },
            ],
            advanced: exportAdvanced,
            createdAt: 1,
            updatedAt: 1,
          },
          draft: null,
        },
      },
    ],
  };
  const item = inventory(metadata, 'video-project', 'p');
  const load = item.load;
  item.descriptor = {
    ...item.descriptor,
    objectCount: 2,
    totalBytes: item.descriptor.totalBytes + exportBlob.size,
  };
  item.load = async () => {
    const loaded = await load();
    return {
      ...loaded,
      objects: [
        ...loaded.objects,
        {
          blob: exportBlob,
          ref: {
            objectId: 'export-obj',
            path: 'Exports/export.webm',
            filename: 'export.webm',
            mimeType: exportBlob.type,
            size: exportBlob.size,
          },
        },
      ],
    };
  };
  const { raw, envelope } = await roundtrip(item);
  expect(raw.metadata).toMatchObject({
    faviconObjectIds: [expect.any(String), expect.any(String)],
  });
  const parsed = parsePortableVideoProjectMetadata(envelope.metadata);
  expect(parsed.entry.project.clips[0]).toHaveProperty('windowHeader.faviconDataUrl', favicon);
  expect(
    parsed.projectAssets[0]?.videoReview?.workspace.advanced.sourceStyles?.[0]?.windowHeader
      ?.faviconDataUrl
  ).toBe(favicon);
  const exportReview = parsed.projectExports[0]!.videoReview!;
  expect(
    exportReview.workspace.baseline?.advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl
  ).toBe(faviconAlt);
  expect(
    replayReviewHistory(
      exportReview.workspace.history,
      1,
      exportReview.workspace.source,
      exportReview.workspace.baseline
    ).advancedContent.sourceStyles?.[0]?.windowHeader?.faviconDataUrl
  ).toBe(favicon);
});

it.each(['advanced', 'before', 'after'] as const)(
  'validates Style favicon transport in %s',
  async (slot) => {
    const base = recordingMetadata();
    const advanced = createQuickEditAdvancedState();
    const empty = reviewAdvancedContentBaseline(advanced);
    const withFavicon = {
      ...empty,
      sourceStyles: [sourceStyle('style-only', 0, 0.5, header)],
    };
    const cut = {
      id: 'cut',
      kind: 'cut',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    } as const;
    const workspace = base.videoReview.workspace;
    const retained = {
      ...withFavicon,
      sourceStyles: [...withFavicon.sourceStyles, sourceStyle('removed', 0.5, 1, header)],
    };
    const baseline = {
      annotations: [],
      edits: [cut],
      canvasComments: [],
      advancedContent: retained,
    };
    const initial = replayReviewHistory([], 0, workspace.source, baseline);
    const projected = applyReviewOperation(
      initial,
      {
        id: 'preview-delete',
        at: 2,
        target: 'edit',
        before: initial.edits[0]!,
        after: null,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      workspace.source
    );
    const mixed = createReviewTimelineDeleteOperation({
      id: 'mixed-delete',
      at: 2,
      edits: initial.edits,
      before: projected.advancedContent,
      after: {
        ...projected.advancedContent,
        sourceStyles:
          slot === 'after' ? (projected.advancedContent.sourceStyles?.slice(0, 1) ?? []) : [],
      },
    })!;
    const metadata = {
      ...base,
      videoReview: {
        ...base.videoReview,
        workspace:
          slot === 'advanced'
            ? { ...workspace, history: [], advanced: { ...advanced, ...withFavicon } }
            : {
                ...workspace,
                formatVersion: 2,
                baseline,
                history: [{ ...mixed, ...CANONICAL_REVIEW_EDIT_FLAGS }],
                advanced: { ...advanced, ...retained },
              },
      },
    };
    const encoded = await encodeBackupMetadata(inventory(metadata), 1);
    const payload = await encoded.item.load();
    if (
      typeof payload.metadata !== 'object' ||
      payload.metadata === null ||
      Array.isArray(payload.metadata)
    )
      throw new Error('Missing fixture transport');
    const payloadId = payload.metadata['payloadObjectId']!;
    const faviconIds = payload.metadata['faviconObjectIds']!;
    const rootIndex = payload.objects.findIndex((item) => item.ref.objectId === payloadId);
    const rootText = await readArchiveRootObjectSource(payload.objects[rootIndex]!).then((blob) =>
      blob.text()
    );

    const decodeWithRoot = async (nextRoot: unknown) => {
      const rootBlob = new Blob([JSON.stringify(nextRoot)], { type: 'application/json' });
      const objects = payload.objects.map((item, index) =>
        index === rootIndex ? { blob: rootBlob, ref: { ...item.ref, size: rootBlob.size } } : item
      );
      const reader = {
        entry: (path: string) => {
          const found = objects.find((item) => item.ref.path === path);
          return found
            ? {
                path,
                size: found.ref.size,
                compressedSize: found.ref.size,
                crc32: 0,
                directory: false,
                text: async () => (await readArchiveRootObjectSource(found)).text(),
                pipeTo: async (destination: WritableStream<Uint8Array>) =>
                  (await readArchiveRootObjectSource(found)).stream().pipeTo(destination),
              }
            : null;
        },
        entries: () => [],
        close: async () => {},
      };
      return decodeBackupMetadata(reader, {
        descriptor: encoded.item.descriptor,
        metadata: { payloadObjectId: payloadId!, faviconObjectIds: faviconIds },
        objects: objects.map((item) => item.ref),
      });
    };

    const styleAtSlot = (root: ReturnType<typeof JSON.parse>) => {
      const workspace = root.videoReview.workspace;
      return (slot === 'advanced' ? workspace.advanced : workspace.history[0][slot])
        .sourceStyles[0];
    };
    const inlineRoot = JSON.parse(rootText);
    styleAtSlot(inlineRoot).windowHeader = header;
    await expect(decodeWithRoot(inlineRoot)).rejects.toMatchObject({
      reason: 'resource-invalid',
      resourceRole: 'favicon',
    });

    const missingRoot = JSON.parse(rootText);
    styleAtSlot(missingRoot).windowHeader.faviconObjectId = 'missing-icon';
    await expect(decodeWithRoot(missingRoot)).rejects.toMatchObject({
      reason: 'resource-invalid',
      resourceRole: 'favicon',
    });

    if (slot === 'advanced') {
      const unusedRoot = JSON.parse(rootText);
      delete styleAtSlot(unusedRoot).windowHeader;
      await expect(decodeWithRoot(unusedRoot)).rejects.toMatchObject({
        reason: 'resource-invalid',
      });
    }
    expect(rootText).not.toContain('data:');
    const references = styleAtSlot(JSON.parse(rootText)).windowHeader;
    expect(references).toHaveProperty('faviconObjectId');
    expect(faviconIds).toEqual([references.faviconObjectId]);
    expect(
      payload.objects.find((item) => item.ref.objectId === references.faviconObjectId)?.ref
    ).toMatchObject({
      filename: 'favicon.png',
      mimeType: 'image/png',
    });
  }
);
