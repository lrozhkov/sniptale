import { buildRecordingMediaEntry } from '../../composition/persistence/media-library/entry-mapping';
import { preparePortableRampReview } from '../../composition/persistence/review-workspaces/backup-restore';
import {
  annotation,
  sequenceWithSources,
  workspace,
} from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import type { RampWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../features/video/review/document';
import { differenceOfSequence } from '../../features/video/review/montage/history';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { attempt, mediaEnvelope, projectWithExportsAttempt } from './incoming.test-support';
import { createSyncAttempt, hashSyncText } from './wire-record';

function original(id: string, startedAt: number) {
  const recordingGroup = {
    role: 'display' as const,
    groupId: 'capture-' + id,
    order: 0,
    sourceLabel: null,
    startedAt,
  };
  const record = {
    id,
    filename: id + '.webm',
    createdAt: 1,
    mimeType: 'video/webm',
    size: 6,
    recordingGroup,
  };
  const ref = { assetId: 'native-' + id, size: record.size, mimeType: record.mimeType };
  const media = buildRecordingMediaEntry({ ...record, assetId: ref.assetId });
  const source = {
    ...workspace.source,
    id,
    duration: 12,
    assetId: ref.assetId,
    mediaId: media.id,
    hasAudio: true,
    recording: {
      id,
      groupId: recordingGroup.groupId,
      role: recordingGroup.role,
      startedAt,
    },
  };
  const object = {
    objectId: id,
    filename: record.filename,
    path: '_sniptale/assets/' + id + '/' + record.filename,
    mimeType: record.mimeType,
    size: record.size,
  };
  const metadata = { entry: media, originalObjectId: id, recording: { entry: record } };
  return { source, metadata, object, original: { media, ref, recordingGroup } };
}

const ramp = {
  version: 1,
  mode: 'speed',
  curve: 'smooth',
  sourceStart: 2,
  sourceEnd: 10,
  seconds: 2.45,
  inSeconds: 0.4,
  outSeconds: 0.8,
  windowStart: 0,
  windowEnd: 2.45,
} as const;

function linkedReview(primary: ReturnType<typeof original>): RampWorkspace {
  // A protected clip can still need its nonlinear source map after the speed edit is removed.
  const span = { start: 2, end: 3, offset: 0, rate: 4, ramp: { ...ramp, windowEnd: 0.4 } };
  const advanced = {
    ...workspace.advanced,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [{ ...createReviewPrivacy(2, 2.4, 0, 'cover'), visualAnchor: [span] }],
    },
  };
  return {
    ...workspace,
    aggregateId: 'recording:quick-project:protected',
    formatVersion: 6,
    project: {
      name: 'Protected',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 },
    },
    source: { ...workspace.source, duration: 12 },
    sourceAssetId: primary.source.assetId,
    sourceMediaId: primary.source.mediaId,
    history: [],
    advanced,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  };
}

function sequence(
  primary: ReturnType<typeof original>,
  second: ReturnType<typeof original>
): RampWorkspace {
  const base = sequenceWithSources(0, primary.source, second.source);
  const before = replayReviewHistory(base.history, 2, base.source, base.baseline).sequence!;
  const track = before.tracks[0]!;
  const clip = { ...track.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const change = differenceOfSequence(before, { ...before, tracks: [{ ...track, clips: [clip] }] });
  base.history.push({ id: 'ramp', target: 'sequence', action: 'speed', at: 3, change });
  return { ...base, formatVersion: 7 };
}

function envelope(id: string, metadata: unknown, objects: ReturnType<typeof original>['object'][]) {
  return parseRootEnvelope({
    descriptor: {
      rootKind: 'media',
      rootId: id,
      mediaSubtype: 'library-item',
      metadataPath: 'Metadata/root.json',
      objectCount: objects.length,
      totalBytes: objects.reduce((sum, o) => sum + o.size, 0),
    },
    metadata: JSON.parse(JSON.stringify(metadata)),
    objects,
  });
}

/** Synthetic input only. No queue or production writer emits a new operation. */
export function reviewFormatFixture(version: 6 | 7 = 6) {
  const a = original('one', 0);
  const b = original('two', 3.125);
  const originals = version === 7 ? [a, b] : [a];
  const project = version === 7 ? sequence(a, b) : linkedReview(a);
  const id = project.aggregateId;
  const snapshot = {
    workspace: project,
    draft: { aggregateId: id, revision: 7, annotation, before: null, updatedAt: 4 },
  };
  const videoReview = preparePortableRampReview({
    aggregateId: id,
    sourceAssetId: a.source.assetId,
    snapshot,
    expectedSnapshot: snapshot,
    ...(version === 7
      ? { originals: new Map(originals.map((row) => [row.source.mediaId, row.original])) }
      : {}),
  });
  const metadata = {
    ...a.metadata,
    entry: { ...a.metadata.entry, id },
    linkedSourceMediaId: a.source.mediaId,
    videoReview,
    ...(version === 7
      ? { reviewSources: [{ ...b.metadata, libraryMediaId: b.source.mediaId }] }
      : {}),
  };
  const root = envelope(
    id,
    metadata,
    originals.map((row) => row.object)
  );
  const dependencies = originals.map((row) => ({
    mediaId: row.source.mediaId,
    basis: ['original-' + row.source.id],
  }));
  const operation = {
    format: 'sniptale-sync-operation',
    version: 6,
    spaceId: 'space',
    operationId: 'review-' + version,
    rootKind: 'video-review',
    rootId: id,
    reviewSourceMediaId: a.source.mediaId,
    kind: 'edit',
    parents: [],
    dependencies,
    envelope: root,
    objects: root.objects.map((item) => ({
      objectId: item.objectId,
      sha256: hashSyncText(item.objectId),
    })),
  };
  const mediaAttempts = () =>
    Promise.all(
      originals.map((row, index) =>
        attempt(
          envelope(row.source.mediaId, row.metadata, [row.object]),
          'original-' + row.source.id,
          index + 41,
          [],
          1,
          new Map([[row.object.objectId, hashSyncText(row.object.objectId)]])
        )
      )
    );
  return { operation, metadata, mediaAttempts };
}

export function reviewAttemptFixture(
  operation: ReturnType<typeof reviewFormatFixture>['operation'],
  attemptId = '00000000-0000-0000-0000-000000000050'
) {
  const operationText = JSON.stringify(operation);
  const prefix = hashSyncText(operation.spaceId);
  const objects = operation.envelope.objects.map(({ objectId, filename }) => ({
    objectId,
    remoteKey: ['Files', prefix, attemptId, objectId, filename].join('/'),
  }));
  const recordText = JSON.stringify({
    format: 'sniptale-sync-attempt',
    version: 1,
    attemptId,
    operationText,
    operationSha256: hashSyncText(operationText),
    objects,
  });
  return {
    recordText,
    operationText,
    attemptId,
    recordKey:
      '.sniptale/' + prefix + '/records/' + attemptId + '-' + hashSyncText(recordText) + '.json',
  };
}

// Populate the same remote namespace with two legacy generations and a linked sequence.
export async function mixedReviewCatalog() {
  const { operation, mediaAttempts } = reviewFormatFixture(7);
  const old = [
    ...(await mediaAttempts()),
    await attempt(mediaEnvelope().envelope, 'media-op'),
    await projectWithExportsAttempt(33),
  ];
  const records = await Promise.all(
    old.map((row) => createSyncAttempt(row.operationText, row.attemptId, row.objects))
  );
  const review = reviewAttemptFixture(operation);
  return { operation, review, records: [...records, review] };
}

/** The document version is known, but its owner has no reader in this client. */
export function unsupportedImageRecord() {
  const { operation } = reviewFormatFixture();
  const raw = JSON.parse(JSON.stringify(operation));
  raw.rootKind = 'image-project';
  raw.rootId = 'image:one';
  raw.operationId = 'image-op';
  delete raw.reviewSourceMediaId;
  raw.envelope.descriptor.rootId = raw.rootId;
  raw.envelope.metadata = { workspace: { history: { requiresDocumentVersion: 6, rows: null } } };
  return reviewAttemptFixture(raw, '00000000-0000-0000-0000-000000000057');
}
