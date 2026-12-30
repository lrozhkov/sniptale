import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../../../features/video/review/advanced/defaults';
import { layerMaskMediaVersion, parsePortableMediaMetadata } from './media';
import { readSpeedRamps } from '../../../../features/video/review/speed-ramp-storage';
import { createReviewPrivacy } from '../../../../features/video/review/annotation-effects/shape';
import { reviewAdvancedContentBaseline } from '../../../../features/video/review/document';
import { sequenceBackupWorkspace } from '../../../../composition/persistence/review-workspaces/backup-restore.test-support';
import { preparePortableRampReview } from '../../../../composition/persistence/review-workspaces/backup-restore';
import type { SequenceOriginal } from '../../../../composition/persistence/review-workspaces/sequence-sources';
import { nestedMediaReviewFixture } from '../root-publication/media.review-assets.test-support';
import { encodePortableReviewAssetRefs } from '../../../../composition/persistence/review-workspaces/asset-refs';
import { createQuickEditWebcam } from '../../../../features/video/review/advanced/webcam';
import { createLibraryLifecycle } from '../../../../composition/persistence/library-lifecycle/contracts';

it('detects only a masked document or declared mask history in the image workspace', () => {
  expect(layerMaskMediaVersion({ workspace: { document: { version: 7 } } })).toBe(6);
  expect(
    layerMaskMediaVersion({
      workspace: { document: { version: 3 }, history: { requiresDocumentVersion: 6 } },
    })
  ).toBe(6);
  expect(
    layerMaskMediaVersion({
      workspace: { document: { version: 7 }, history: { requiresDocumentVersion: 7 } },
    })
  ).toBe(7);
  expect(
    layerMaskMediaVersion({
      workspace: { document: { version: NaN }, history: { requiresDocumentVersion: 7 } },
    })
  ).toBe(7);
  expect(
    layerMaskMediaVersion({
      workspace: { document: { version: 7 }, history: { requiresDocumentVersion: NaN } },
    })
  ).toBe(6);
  for (const value of [
    null,
    {},
    { workspace: null },
    { workspace: { document: { version: 7.5 } } },
    { workspace: { history: { requiresDocumentVersion: 6.5 } } },
    { document: { version: 7 } },
    { workspace: { document: { version: 6 }, history: { version: 2 } } },
    { workspace: { history: { requiresDocumentVersion: '6' } } },
  ])
    expect(layerMaskMediaVersion(value)).toBeUndefined();
});

function metadata() {
  return {
    entry: {
      id: 'export:e',
      kind: 'export',
      filename: 'result.webm',
      originalFilename: 'result.webm',
      source: { kind: 'project-export', exportId: 'e', projectId: 'p' },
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
    originalObjectId: 'o',
    projectExport: {
      id: 'e',
      projectId: 'p',
      filename: 'result.webm',
      createdAt: 1,
      duration: 2,
      size: 6,
      width: 640,
      height: 360,
      fps: 30,
      mimeType: 'video/webm',
    },
    videoReview: {
      workspace: {
        aggregateId: 'export:e',
        formatVersion: 1,
        source: { duration: 2, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
        revision: 1,
        cursor: 0,
        history: [],
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    },
  };
}

function recordingMetadata() {
  return {
    entry: {
      id: 'recording:recording-one',
      kind: 'recording',
      filename: 'recording.webm',
      originalFilename: 'recording.webm',
      source: { kind: 'recording', recordingId: 'recording-one' },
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
    originalObjectId: 'recording-object',
    recording: {
      entry: {
        createdAt: 1,
        filename: 'recording.webm',
        id: 'recording-one',
        mimeType: 'video/webm',
        size: 6,
      },
    },
  };
}

it('parses a standalone project video review without changing the supplied metadata', () => {
  const input = metadata();
  const before = structuredClone(input);
  // A legacy portable workspace parses as the v2 normalized record the restore writes.
  expect(parsePortableMediaMetadata(input).videoReview).toEqual({
    ...input.videoReview,
    workspace: { ...input.videoReview.workspace, advanced: createQuickEditAdvancedState() },
  });
  expect(input).toEqual(before);
});

it('admits a durable scenario image and a project audio file as portable library roots', () => {
  const image = metadata();
  const { projectExport: _export, videoReview: _review, ...imageRoot } = image;
  expect(
    parsePortableMediaMetadata({
      ...imageRoot,
      entry: {
        ...imageRoot.entry,
        id: 'scenario-asset:one',
        kind: 'image',
        mimeType: 'image/png',
        filename: 'image.png',
        originalFilename: 'image.png',
        source: { kind: 'stored-asset', assetId: 'portable' },
      },
    }).entry.source
  ).toEqual({ kind: 'stored-asset', assetId: 'portable' });
  expect(
    parsePortableMediaMetadata({
      ...imageRoot,
      entry: {
        ...imageRoot.entry,
        id: 'project-asset:audio',
        kind: 'audio',
        mimeType: 'audio/webm',
        filename: 'audio.webm',
        originalFilename: 'audio.webm',
        source: { kind: 'project-asset', projectAssetId: 'audio' },
      },
      projectAsset: {
        id: 'audio',
        mimeType: 'audio/webm',
        size: 6,
        createdAt: 1,
      },
    }).projectAsset?.mimeType
  ).toBe('audio/webm');
});

it('rejects invalid byte ownership, local identity, history and review source', () => {
  const input = metadata();
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      projectExport: { ...input.projectExport, id: 'different' },
    })
  ).toThrow('association');
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      projectExport: { ...input.projectExport, assetId: 'local' },
    })
  ).toThrow('association');
  expect(() => parsePortableMediaMetadata({ ...input, recording: {} })).toThrow('multiple');
  for (const patch of [
    { aggregateId: 'wrong' },
    { cursor: 1 },
    { source: { ...input.videoReview.workspace.source, size: 7 } },
  ]) {
    expect(() =>
      parsePortableMediaMetadata({
        ...input,
        videoReview: {
          ...input.videoReview,
          workspace: { ...input.videoReview.workspace, ...patch },
        },
      })
    ).toThrow();
  }
  expect(() => parsePortableMediaMetadata({ ...input, projectExport: undefined })).toThrow(
    'association'
  );
});

it('admits the original claim only through the archive format boundary', () => {
  const input = { ...metadata(), savedIndependently: false };
  expect(() => parsePortableMediaMetadata(input)).toThrow('explicit format admission');
  expect(
    parsePortableMediaMetadata(input, { allowLibraryRelationships: true }).savedIndependently
  ).toBe(false);
  expect(() =>
    parsePortableMediaMetadata(
      { ...input, originalSaveId: 'local-witness' },
      { allowLibraryRelationships: true }
    )
  ).toThrow('Portable media root metadata is invalid');
});

it.each(['stored-asset', 'screenshot'] as const)(
  'refuses a linked Quick Edit source from an unsupported native family (%s)',
  (kind) => {
    const { projectExport: _projectExport, ...input } = metadata();
    const projectId = 'export:quick-project:linked';
    const lifecycle = createLibraryLifecycle('library', 1);
    expect(() =>
      parsePortableMediaMetadata(
        {
          ...input,
          entry: { ...input.entry, id: projectId, kind: 'video', lifecycle, source: { kind } },
          linkedSourceMediaId: 'unsupported-source',
          videoReview: {
            ...input.videoReview,
            workspace: {
              ...input.videoReview.workspace,
              aggregateId: projectId,
              formatVersion: 3,
              project: { name: 'Linked project', lifecycle },
            },
          },
        },
        { allowLibraryRelationships: true }
      )
    ).toThrow('Portable Library project link is invalid');
  }
);

it('accepts historical WebM project exports without an explicit MIME type', () => {
  const input = metadata();
  const { mimeType: _mime, ...projectExport } = input.projectExport;
  expect(parsePortableMediaMetadata({ ...input, projectExport }).videoReview).toEqual({
    ...input.videoReview,
    workspace: { ...input.videoReview.workspace, advanced: createQuickEditAdvancedState() },
  });
});

it('requires an exact recording source and sidecar identity association', () => {
  const input = recordingMetadata();
  expect(parsePortableMediaMetadata(input).recording?.entry.id).toBe('recording-one');
  expect(() => parsePortableMediaMetadata({ ...input, recording: undefined })).toThrow(
    'recording association'
  );
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      recording: { entry: { ...input.recording.entry, id: 'other-recording' } },
    })
  ).toThrow('recording association');
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      entry: { ...input.entry, id: 'recording:other-recording' },
    })
  ).toThrow('recording association');
});

it('refuses a published root that declares private acquisition membership', async () => {
  const { createMediaLibraryEntry } =
    await import('../../../../composition/persistence/projects/index.test-support');
  const entry = createMediaLibraryEntry({
    id: 'project-asset:public',
    kind: 'video',
    mimeType: 'video/webm',
    source: { kind: 'project-asset', projectAssetId: 'public' },
  });
  expect(() =>
    parsePortableMediaMetadata({
      entry,
      originalObjectId: 'body',
      projectAsset: {
        id: 'public',
        mimeType: entry.mimeType,
        size: entry.size,
        createdAt: 1,
        originMediaId: 'private-origin',
      },
    })
  ).toThrow('association is invalid');
});

it('roundtrips raw phase descriptors and stable observation identities in explicit backup', () => {
  const input = recordingMetadata();
  const telemetry = {
    recordingId: 'recording-one',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 1,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    observationClock: {
      version: 1,
      domain: 'observation',
      segments: [
        {
          id: 'phase',
          documentId: 'doc',
          timeOriginMs: 100000,
          startedAtTimestampMs: 5000,
          observationStartSeconds: 5,
          mediaStartEstimateSeconds: 0.4,
          mapping: null,
        },
      ],
    },
    capabilities: {
      version: 1,
      pointer: 'available',
      keyboard: 'available',
      wheel: 'available',
      coverage: 'document',
      timing: { mode: 'approximate', accuracyMs: null },
    },
  };
  const portable = { ...input, recording: { ...input.recording, telemetry } };
  const restored = parsePortableMediaMetadata(JSON.parse(JSON.stringify(portable)));
  expect(restored.recording?.telemetry).toEqual(telemetry);
  expect(portable.recording.telemetry.observationClock.domain).toBe('observation');
});

it.each([false, true])('admits an exact reachable private review closure (cycle=%s)', (cycle) => {
  const input = nestedMediaReviewFixture(cycle).metadata;
  const before = structuredClone(input);
  const parsed = parsePortableMediaMetadata(input);
  expect(parsed.reviewAssets?.map((asset) => asset.entry.id)).toEqual(['b', 'c']);
  expect(parsed.reviewAssets?.[0]?.videoReview?.workspace.cursor).toBe(0);
  expect(parsed.reviewAssets?.[0]?.videoReview?.workspace.history).toHaveLength(1);
  expect(parsed.reviewAssets?.[1]?.videoReview?.draft?.annotation.text).toBe('Draft c');
  expect(input).toEqual(before);
});

it('preserves legacy direct-only resources without optional private reviews', () => {
  const input = nestedMediaReviewFixture(false).metadata;
  const { videoReview: _nested, ...asset } = input.reviewAssets[0]!;
  const parsed = parsePortableMediaMetadata({ ...input, reviewAssets: [asset] });
  expect(parsed.reviewAssets).toEqual([asset]);
});

it('refuses missing, duplicate, foreign and borrowed private review declarations', () => {
  const input = nestedMediaReviewFixture(false).metadata;
  expect(() =>
    parsePortableMediaMetadata({ ...input, reviewAssets: [input.reviewAssets[0]] })
  ).toThrow('references');
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      reviewAssets: [...input.reviewAssets, input.reviewAssets[0]],
    })
  ).toThrow('duplicate');
  for (const patch of [
    { libraryMediaId: 'project-asset:b', publishToLibrary: undefined },
    {
      videoReview: {
        ...input.reviewAssets[0]!.videoReview,
        workspace: {
          ...input.reviewAssets[0]!.videoReview.workspace,
          aggregateId: 'project-asset:foreign',
        },
      },
    },
    { entry: { ...input.reviewAssets[0]!.entry, mimeType: 'image/png' } },
    { entry: { ...input.reviewAssets[0]!.entry, mimeType: 'video/mp4' } },
    { entry: { ...input.reviewAssets[0]!.entry, size: 7 } },
  ])
    expect(() =>
      parsePortableMediaMetadata({
        ...input,
        reviewAssets: [{ ...input.reviewAssets[0], ...patch }, input.reviewAssets[1]],
      })
    ).toThrow();
});

it('refuses a disconnected private review cycle even when every declaration is referenced by another orphan', () => {
  const input = nestedMediaReviewFixture(false).metadata;
  const orphan = (id: string, child: string) => ({
    entry: { id, createdAt: 1, size: 6, mimeType: 'video/webm' },
    filename: `${id}.webm`,
    objectId: `${id}-object`,
    publishToLibrary: false,
    videoReview: encodePortableReviewAssetRefs({
      workspace: {
        aggregateId: `project-asset:${id}`,
        formatVersion: 1,
        source: input.videoReview.workspace.source,
        revision: 1,
        cursor: 0,
        history: [],
        advanced: {
          ...createQuickEditAdvancedState(),
          webcam: createQuickEditWebcam(
            `project-asset:${child}`,
            input.videoReview.workspace.source,
            input.videoReview.workspace.source
          ),
        },
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    }),
  });
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      reviewAssets: [...input.reviewAssets, orphan('d', 'e'), orphan('e', 'd')],
    })
  ).toThrow('references');
});

it('accepts a native PNG project export and rejects a contradictory source MIME', () => {
  const { videoReview: _review, ...input } = metadata();
  input.entry.mimeType = 'image/png';
  input.entry.filename = 'saved.png';
  input.entry.originalFilename = 'saved.png';
  input.projectExport.mimeType = 'image/png';
  input.projectExport.filename = 'saved.png';
  expect(parsePortableMediaMetadata(input).projectExport?.mimeType).toBe('image/png');
  input.projectExport.mimeType = 'video/webm';
  expect(() => parsePortableMediaMetadata(input)).toThrow('association is invalid');
});

it('retains a bound cursor attachment and refuses a descriptor whose bytes are missing', () => {
  const input = recordingMetadata();
  const descriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: 'a'.repeat(32),
    state: 'complete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 3,
    totalSamples: 1,
    totalBytes: 512,
    streamSha256: 'b'.repeat(64),
  };
  const telemetry = {
    recordingId: input.recording.entry.id,
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    cursorTrajectory: descriptor,
  };
  const cursorAttachment = {
    recordingId: input.recording.entry.id,
    sourceRecordingId: 'canonical-source',
    width: 640,
    height: 360,
    descriptor,
    objectId: 'cursor-object',
  };
  const metadata = { ...input, recording: { ...input.recording, telemetry, cursorAttachment } };
  expect(parsePortableMediaMetadata(metadata).recording?.cursorAttachment).toEqual(
    cursorAttachment
  );
  for (const recording of [
    { ...input.recording, telemetry },
    { ...metadata.recording, cursorAttachment: { ...cursorAttachment, recordingId: 'another' } },
    {
      ...metadata.recording,
      cursorAttachment: {
        ...cursorAttachment,
        descriptor: { ...descriptor, streamSha256: 'c'.repeat(64) },
      },
    },
    { ...input.recording, cursorAttachment },
  ])
    expect(() => parsePortableMediaMetadata({ ...input, recording })).toThrow(
      'recording association'
    );
});

it('refuses local event file references and nonempty event metadata without admitted portable bytes', () => {
  const input = recordingMetadata();
  const recordingEvents = {
    format: 'recording-events-v1',
    formatVersion: 1,
    algorithm: 'lossless-v1',
    encoding: 'json-utf8-v1',
    eventStreamId: 'b'.repeat(32),
    state: 'incomplete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 3,
    totalBytes: 512,
    streamSha256: 'd'.repeat(64),
  };
  const telemetry = {
    recordingId: input.recording.entry.id,
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    recordingEvents,
  };
  const recordingEventsSnapshot = {
    sourceRecordingId: 'canonical-source',
    ref: {
      assetId: 'local-events-file',
      createdAt: 1,
      location: { kind: 'opfs', objectKey: 'objects/local-events-file' },
      mimeType: 'application/octet-stream',
      size: 516,
      sha256: recordingEvents.streamSha256,
    },
  };
  const eventsAttachment = {
    recordingId: input.recording.entry.id,
    sourceRecordingId: 'canonical-source',
    descriptor: recordingEvents,
    objectId: 'events-object',
  };
  expect(
    parsePortableMediaMetadata({
      ...input,
      recording: { ...input.recording, telemetry, eventsAttachment },
    }).recording?.eventsAttachment
  ).toEqual(eventsAttachment);
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      recording: {
        ...input.recording,
        telemetry: { ...telemetry, recordingEventsSnapshot },
        eventsAttachment,
      },
    })
  ).toThrow('recording association');
  expect(() =>
    parsePortableMediaMetadata({
      ...input,
      recording: {
        ...input.recording,
        telemetry,
        eventsAttachment: { ...eventsAttachment, recordingId: 'foreign' },
      },
    })
  ).toThrow('recording association');
  for (const facts of [telemetry, { ...telemetry, recordingEventsSnapshot }])
    expect(() =>
      parsePortableMediaMetadata({ ...input, recording: { ...input.recording, telemetry: facts } })
    ).toThrow('recording association');
});

it('admits only linked ramp projects and refuses malformed profiles or undeclared assets', () => {
  const base = metadata();
  const id = 'export:quick-project:edit';
  const span = {
    start: 2,
    end: 3,
    offset: 0,
    rate: 4,
    ramp: {
      version: 1,
      mode: 'speed',
      curve: 'smooth',
      sourceStart: 2,
      sourceEnd: 10,
      seconds: 2.45,
      inSeconds: 0.4,
      outSeconds: 0.8,
      windowStart: 0,
      windowEnd: 0.4,
    },
  } as const;
  const advanced = {
    ...createQuickEditAdvancedState(),
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [{ ...createReviewPrivacy(2, 2.4, 0, 'cover'), visualAnchor: [span] }],
    },
  };
  const project = {
    name: 'Protected',
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  };
  const value = {
    ...base,
    linkedSourceMediaId: base.entry.id,
    entry: { ...base.entry, id, lifecycle: project.lifecycle },
    videoReview: {
      draft: null,
      workspace: {
        ...base.videoReview.workspace,
        formatVersion: 6,
        aggregateId: id,
        project,
        source: { ...base.videoReview.workspace.source, duration: 12 },
        advanced,
        baseline: {
          edits: [],
          annotations: [],
          canvasComments: [],
          advancedContent: reviewAdvancedContentBaseline(advanced),
        },
      },
    },
  };
  const parse = (input: unknown) =>
    parsePortableMediaMetadata(input, { allowLibraryRelationships: true, reader: readSpeedRamps });
  expect(
    parse(value).videoReview?.workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor
  ).toEqual([span]);
  for (const raw of [
    { ...value, linkedSourceMediaId: undefined },
    { ...value, reviewAssets: [{ objectId: 'extra', entry: {} }] },
    {
      ...value,
      videoReview: {
        ...value.videoReview,
        workspace: { ...value.videoReview.workspace, formatVersion: 4 },
      },
    },
    {
      ...value,
      videoReview: {
        ...value.videoReview,
        workspace: { ...value.videoReview.workspace, formatVersion: 99 },
      },
    },
  ])
    expect(() => parse(raw)).toThrow();
  expect(() =>
    parsePortableMediaMetadata(
      { ...value, reader: 'readSpeedRamps' },
      { allowLibraryRelationships: true }
    )
  ).toThrow();
  const damaged = JSON.parse(JSON.stringify(value));
  for (const content of [
    damaged.videoReview.workspace.advanced,
    damaged.videoReview.workspace.baseline.advancedContent,
  ])
    content.annotationEffects.shapeClips[0].visualAnchor[0].ramp.sourceEnd = 13;
  expect(() => parse(damaged)).toThrow();
});

it('checks the retained recording group and exact first sample for a profiled sequence', () => {
  const project = sequenceBackupWorkspace(0);
  const first = project.baseline!.sequence!.sources[0]!;
  const group = { groupId: 'capture-one', role: 'display' as const, order: 0, sourceLabel: null };
  const source = recordingMetadata();
  const lifecycle = createLibraryLifecycle('library', 1);
  const media = {
    ...source.entry,
    id: 'recording:one',
    kind: 'recording' as const,
    source: { kind: 'recording' as const, recordingId: 'one' },
    lifecycle,
    recordingGroup: group,
  };
  const second = {
    ...media,
    id: 'project-asset:two',
    kind: 'video' as const,
    source: { kind: 'project-asset' as const, projectAssetId: 'two' },
    size: 7,
  };
  const { recordingGroup: _group, ...entry } = second;
  const ref = { assetId: first.assetId, size: 6, mimeType: 'video/webm' };
  const snapshot = { workspace: { ...project, formatVersion: 7 as const }, draft: null };
  const value = {
    ...source,
    entry: { ...media, id: project.aggregateId },
    linkedSourceMediaId: media.id,
    recording: { entry: { ...source.recording.entry, id: 'one', recordingGroup: group } },
    videoReview: preparePortableRampReview({
      snapshot,
      expectedSnapshot: snapshot,
      aggregateId: project.aggregateId,
      sourceAssetId: first.assetId,
      originals: new Map<string, SequenceOriginal>([
        [media.id, { media, ref, recordingGroup: group }],
        [entry.id, { media: entry, ref: { ...ref, assetId: 'local-second', size: 7 } }],
      ]),
    }),
    reviewSources: [
      {
        entry,
        libraryMediaId: entry.id,
        originalObjectId: 'other',
        projectAsset: { id: 'two', mimeType: 'video/webm', size: 7, createdAt: 1 },
      },
    ],
  };
  const parse = () =>
    parsePortableMediaMetadata(value, { allowLibraryRelationships: true, reader: readSpeedRamps });
  expect(parse().videoReview?.workspace.formatVersion).toBe(7);
  for (const change of [{ startedAt: 0 }, { groupId: 'wrong' }, { role: 'microphone' }]) {
    Object.assign(value.recording.entry, { recordingGroup: { ...group, ...change } });
    expect(parse).toThrow();
  }
});
