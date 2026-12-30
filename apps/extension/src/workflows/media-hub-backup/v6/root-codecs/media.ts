import { parsePortableImageHistory, type PortableImageHistory } from './image-history';
import {
  isPortableRecordingEventsAttachment,
  type PortableRecordingEventsAttachment,
} from './recording-events';
import { sameReviewVideoContainer } from '../../../../features/video/review/validation';
import type {
  MediaLibraryEntry,
  MediaThumbnailEntry,
} from '../../../../composition/persistence/media-library/contracts';
import type {
  StoredRecordingEntry,
  RecordingTelemetryEntry,
} from '../../../../composition/persistence/recordings/contracts';
import type { StoredWebSnapshotRecord } from '../../../../composition/persistence/web-snapshots/contracts';
import type { StoredImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/contracts';
import type { AggregatePresentationEntry } from '../../../../composition/persistence/aggregate-presentations/contracts';
import { assertPortableEditorDocument, type PortableEditorDocument } from './editor-document';
import {
  readSpeedRamps,
  type RampFormat,
} from '../../../../features/video/review/speed-ramp-storage';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
} from '../../../../composition/persistence/projects/read-guards';
import type {
  StoredProjectAssetEntry,
  StoredProjectExportEntry,
} from '../../../../composition/persistence/projects/contracts';
import {
  parsePortableVideoReview,
  parsePortableRampReview,
  type PortableRampReview,
  type PortableVideoReview,
} from '../../../../composition/persistence/review-workspaces/backup-restore';
import { collectReviewAssetReferences } from '../../../../composition/persistence/review-workspaces/asset-refs';
import {
  matchesSequenceMedia,
  retainedSequenceSources,
  sequenceCarrier,
} from '../../../../composition/persistence/review-workspaces/sequence-sources';
import { parseMediaLibraryEntry } from '../../../../composition/persistence/media-library/read-guards';
import { parseRecordingEntry } from '../../../../composition/persistence/recordings/index.guards';
import { parseRecordingTelemetryEntry } from '../../../../composition/persistence/recordings/telemetry.guards';
import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import {
  isPortableCursorTrajectoryAttachment,
  type PortableCursorTrajectoryAttachment,
} from './cursor-trajectory';

interface PortableMediaReviewAsset {
  entry: Omit<StoredProjectAssetEntry, 'assetId'>;
  filename: string;
  objectId: string;
  libraryMediaId?: string;
  publishToLibrary?: boolean;
  videoReview?: PortableVideoReview;
}

export type PortableReviewSource = Pick<
  PortableMediaMetadata,
  'entry' | 'originalObjectId' | 'recording' | 'projectAsset' | 'projectExport'
> & { libraryMediaId?: string };

export interface PortableMediaThumbnail {
  objectId: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
}

export interface PortableAggregatePresentation {
  entry: Omit<AggregatePresentationEntry, 'previewBlob' | 'thumbnailBlob'>;
  previewObjectId?: string;
  thumbnailObjectId: string;
}

type ArchiveReview = PortableVideoReview | PortableRampReview;
export type ArchiveMediaMetadata = PortableMediaMetadata<ArchiveReview>;

export interface PortableMediaMetadata<Review extends ArchiveReview = PortableVideoReview> {
  entry: Omit<MediaLibraryEntry, 'blob' | 'source' | 'savedIndependently' | 'originalSaveId'> & {
    source:
      | Exclude<MediaLibraryEntry['source'], { kind: 'stored-asset' }>
      | { kind: 'stored-asset' };
  };
  savedIndependently?: boolean;
  linkedSourceMediaId?: string;
  originalObjectId: string;
  projectAsset?: Omit<StoredProjectAssetEntry, 'assetId'>;
  projectExport?: Omit<StoredProjectExportEntry, 'assetId'>;
  videoReview?: Review;
  reviewAssets?: PortableMediaReviewAsset[];
  reviewSources?: PortableReviewSource[];
  thumbnail?: PortableMediaThumbnail;
  recording?: {
    entry: Omit<StoredRecordingEntry, 'assetId'>;
    telemetry?: RecordingTelemetryEntry;
    cursorAttachment?: PortableCursorTrajectoryAttachment;
    eventsAttachment?: PortableRecordingEventsAttachment;
  };
  webSnapshot?: {
    entry: Omit<StoredWebSnapshotRecord, 'packageAssetId' | 'screenshotAssetId'>;
    packageObjectId: string;
    screenshotObjectId: string;
  };
  workspace?: Omit<StoredImageWorkspaceEntry, 'document' | 'history' | 'publicationId'> & {
    document: PortableEditorDocument;
    history?: PortableImageHistory;
  };
  presentation?: PortableAggregatePresentation;
}

/** Independent Quick Edit projects use the original's native source family. */
export function linkedQuickEditPrefix(sourceKind: unknown): string | null {
  if (sourceKind === 'project-export') return 'export:quick-project:';
  if (sourceKind === 'recording' || sourceKind === 'project-asset')
    return `${sourceKind}:quick-project:`;
  return null;
}

/** Removes the local byte identity from a project-asset media original. */
export function encodePortableMediaOriginal(args: {
  projectAsset: StoredProjectAssetEntry;
  originalObjectId: string;
}): Pick<PortableMediaMetadata, 'projectAsset' | 'originalObjectId'> {
  const { assetId: _assetId, ...projectAsset } = args.projectAsset;
  return { originalObjectId: args.originalObjectId, projectAsset };
}

/** Rebinds a portable project-asset original to its prepared media and bytes. */
export function preparePortableMediaOriginal(args: {
  metadata: Pick<PortableMediaMetadata, 'projectAsset'>;
  media: MediaLibraryEntry;
  originalRef: Pick<StoredProjectAssetEntry, 'assetId' | 'mimeType' | 'size'>;
}): StoredProjectAssetEntry | null {
  const projectAsset =
    args.metadata.projectAsset && args.media.source.kind === 'project-asset'
      ? parseProjectAssetEntry({
          ...args.metadata.projectAsset,
          id: args.media.source.projectAssetId,
          assetId: args.originalRef.assetId,
          size: args.originalRef.size,
          mimeType: args.originalRef.mimeType,
        })
      : null;
  if (args.metadata.projectAsset && !projectAsset) {
    throw new Error('Restored project video is invalid.');
  }
  return projectAsset;
}

export function encodePortableThumbnail(
  entry: MediaThumbnailEntry,
  objectId: string
): PortableMediaThumbnail {
  const { blob: _blob, ...metadata } = entry;
  const { assetId: _assetId, ...portable } = metadata;
  return { ...portable, objectId };
}

export function encodePortablePresentation(args: {
  entry: AggregatePresentationEntry;
  previewObjectId?: string;
  thumbnailObjectId: string;
}): PortableAggregatePresentation {
  const { previewBlob: _previewBlob, thumbnailBlob: _thumbnailBlob, ...entry } = args.entry;
  return {
    entry,
    ...(args.previewObjectId ? { previewObjectId: args.previewObjectId } : {}),
    thumbnailObjectId: args.thumbnailObjectId,
  };
}

/** Feature detection only. The media codec still validates the document and its history. */
export function layerMaskMediaVersion(value: unknown) {
  const workspace = isRecord(value) ? value['workspace'] : undefined;
  if (!isRecord(workspace)) return undefined;
  const document = workspace['document'];
  const history = workspace['history'];
  const stored = isRecord(document) ? document['version'] : undefined;
  const retained = isRecord(history) ? history['requiresDocumentVersion'] : undefined;
  const version = Math.max(
    typeof stored === 'number' && Number.isSafeInteger(stored) ? stored - 1 : 0,
    typeof retained === 'number' && Number.isSafeInteger(retained) ? retained : 0
  );
  return version >= 6 ? version : undefined;
}

export function parsePortableMediaMetadata(
  value: unknown,
  admission: { allowLibraryRelationships: true; reader: RampFormat | undefined }
): ArchiveMediaMetadata;
export function parsePortableMediaMetadata(
  value: unknown,
  admission?: { allowLibraryRelationships?: boolean }
): PortableMediaMetadata;
export function parsePortableMediaMetadata(
  value: unknown,
  admission: { allowLibraryRelationships?: boolean; reader?: RampFormat | undefined } = {}
): ArchiveMediaMetadata {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('entry' in value) ||
    typeof value.entry !== 'object' ||
    value.entry === null ||
    !('originalObjectId' in value) ||
    typeof value.originalObjectId !== 'string' ||
    value.originalObjectId.length === 0 ||
    'assetId' in value.entry ||
    'blob' in value.entry ||
    'savedIndependently' in value.entry ||
    'originalSaveId' in value.entry ||
    'originalSaveId' in value ||
    ('savedIndependently' in value && typeof value.savedIndependently !== 'boolean') ||
    !Array.isArray((value as { entry: { tags?: unknown } }).entry.tags)
  ) {
    throw new Error('Portable media root metadata is invalid.');
  }
  if (
    !admission.allowLibraryRelationships &&
    ('savedIndependently' in value || 'linkedSourceMediaId' in value)
  )
    throw new Error('Portable Library relationships require explicit format admission.');
  const metadata = { ...value } as Partial<ArchiveMediaMetadata>;
  if (
    [
      metadata.recording,
      metadata.webSnapshot,
      metadata.projectAsset,
      metadata.projectExport,
    ].filter((owner) => owner !== undefined).length > 1
  ) {
    throw new Error('Portable media root has multiple durable byte owners.');
  }
  if (
    metadata.thumbnail &&
    (typeof metadata.thumbnail.objectId !== 'string' || metadata.thumbnail.objectId.length === 0)
  ) {
    throw new Error('Portable media thumbnail metadata is invalid.');
  }
  if (
    metadata.webSnapshot &&
    (typeof metadata.webSnapshot.packageObjectId !== 'string' ||
      typeof metadata.webSnapshot.screenshotObjectId !== 'string' ||
      metadata.webSnapshot.packageObjectId === metadata.webSnapshot.screenshotObjectId)
  ) {
    throw new Error('Portable web snapshot metadata is invalid.');
  }
  const entry = metadata.entry as { kind?: unknown; source?: { kind?: unknown } };
  const hasWebSnapshotMarker =
    entry.kind === 'web-archive' ||
    entry.source?.kind === 'web-snapshot' ||
    metadata.webSnapshot !== undefined;
  if (
    hasWebSnapshotMarker &&
    !(
      entry.kind === 'web-archive' &&
      entry.source?.kind === 'web-snapshot' &&
      metadata.webSnapshot !== undefined
    )
  ) {
    throw new Error('Portable web snapshot role association is invalid.');
  }
  if (metadata.videoReview !== undefined) {
    if (!metadata.entry) throw new Error('Video review requires video media.');
    const raw: unknown = metadata.videoReview;
    const version =
      isRecord(raw) && isRecord(raw['workspace']) ? raw['workspace']['formatVersion'] : null;
    metadata.videoReview =
      admission.reader === readSpeedRamps &&
      admission.allowLibraryRelationships &&
      typeof metadata.linkedSourceMediaId === 'string' &&
      (version === 6 || version === 7)
        ? parsePortableRampReview(raw, metadata.entry.id, admission.reader)
        : parsePortableVideoReview(raw, metadata.entry.id);
    const carrier = sequenceCarrier(metadata.videoReview.workspace);
    if (!metadata.entry.mimeType.startsWith('video/') && carrier?.recording?.role !== 'microphone')
      throw new Error('Video review requires video media.');
    if ((carrier ?? metadata.videoReview.workspace.source).size !== metadata.entry.size)
      throw new Error('Video review source size is inconsistent.');
  }
  const primary = metadata.videoReview?.primaryMediaId;
  validateRecordingMedia(metadata, primary);
  validateProjectMedia(metadata, primary);
  validateSequenceSources(metadata);
  const reviewAssets = parseReviewAssets(metadata.reviewAssets, metadata.videoReview);
  if (reviewAssets) metadata.reviewAssets = reviewAssets;
  else delete metadata.reviewAssets;
  if (metadata.workspace !== undefined) {
    if (
      !isRecord(metadata.workspace) ||
      Object.hasOwn(metadata.workspace, 'publicationId') ||
      Object.hasOwn(metadata.workspace, 'sourceGeneration') ||
      Object.hasOwn(metadata.workspace, 'sourceMediaId') ||
      Object.hasOwn(metadata.workspace, 'lifecycle')
    )
      throw new Error('Portable image workspace is invalid.');
    assertPortableEditorDocument(metadata.workspace.document);
    if (metadata.workspace.history !== undefined) {
      const history = parsePortableImageHistory(metadata.workspace.history);
      if (!history) throw new Error('Portable image history is invalid.');
      metadata.workspace.history = history;
    }
  }
  if (Object.hasOwn(metadata, 'linkedSourceMediaId')) {
    const sourceId = metadata.linkedSourceMediaId;
    const entry = metadata.entry;
    const kind = entry?.source?.kind;
    const reviewPrefix = linkedQuickEditPrefix(kind);
    if (
      typeof sourceId !== 'string' ||
      sourceId.length === 0 ||
      sourceId.length > 256 ||
      !entry ||
      sourceId === entry.id ||
      metadata.savedIndependently !== undefined ||
      metadata.thumbnail !== undefined ||
      metadata.webSnapshot !== undefined ||
      entry.lifecycle?.storageClass !== 'library' ||
      (metadata.workspace
        ? metadata.workspace.aggregateId !== entry.id ||
          metadata.videoReview !== undefined ||
          (entry.kind !== 'image' && entry.kind !== 'screenshot') ||
          !entry.mimeType.startsWith('image/') ||
          (kind !== 'screenshot' && kind !== 'stored-asset' && kind !== 'project-asset')
        : !metadata.videoReview?.workspace.project ||
          metadata.presentation !== undefined ||
          !reviewPrefix ||
          !(primary
            ? /^(recording|export|project-asset):quick-project:.+$/.test(entry.id)
            : entry.id.startsWith(reviewPrefix) && entry.id.length > reviewPrefix.length))
    ) {
      throw new Error('Portable Library project link is invalid.');
    }
  }
  return metadata as ArchiveMediaMetadata;
}

function parseReviewAssets(
  value: unknown,
  review: ArchiveReview | undefined
): PortableMediaReviewAsset[] | undefined {
  if (value === undefined && !review) return undefined;
  if (value !== undefined && !Array.isArray(value)) {
    throw new Error('Portable media review assets are invalid.');
  }
  const assets: PortableMediaReviewAsset[] = (value ?? []).map((raw) => {
    if (
      !isRecord(raw) ||
      !isRecord(raw['entry']) ||
      'assetId' in raw['entry'] ||
      typeof raw['filename'] !== 'string' ||
      typeof raw['objectId'] !== 'string' ||
      !raw['objectId'] ||
      (raw['publishToLibrary'] !== undefined && typeof raw['publishToLibrary'] !== 'boolean') ||
      (raw['libraryMediaId'] !== undefined &&
        (raw['libraryMediaId'] !== `project-asset:${raw['entry']['id']}` ||
          raw['publishToLibrary'] === false))
    )
      throw new Error('Portable media review asset is invalid.');
    const entry = parseProjectAssetEntry({ ...raw['entry'], assetId: 'portable' });
    if (!entry) throw new Error('Portable media review asset is invalid.');
    const videoReview =
      raw['videoReview'] === undefined
        ? undefined
        : parsePortableVideoReview(raw['videoReview'], `project-asset:${entry.id}`);
    if (
      videoReview &&
      (raw['libraryMediaId'] !== undefined ||
        raw['publishToLibrary'] !== false ||
        !entry.mimeType.startsWith('video/') ||
        videoReview.workspace.source.size !== entry.size ||
        !sameReviewVideoContainer(videoReview.workspace.source.mimeType, entry.mimeType))
    )
      throw new Error('Portable private review source association is invalid.');
    const { assetId: _assetId, ...portable } = entry;
    return {
      entry: portable,
      filename: raw['filename'],
      objectId: raw['objectId'],
      ...(videoReview ? { videoReview } : {}),
      ...(typeof raw['libraryMediaId'] === 'string'
        ? { libraryMediaId: raw['libraryMediaId'] }
        : {}),
      ...(typeof raw['publishToLibrary'] === 'boolean'
        ? { publishToLibrary: raw['publishToLibrary'] }
        : {}),
    };
  });
  const ids = assets.map((asset) => asset.entry.id);
  const objectIds = assets.map((asset) => asset.objectId);
  if (new Set(ids).size !== ids.length || new Set(objectIds).size !== objectIds.length) {
    throw new Error('Portable media review assets contain duplicate identities.');
  }
  const referenced = new Set<string>();
  const retain = (owner: ArchiveReview) => {
    for (const reference of collectReviewAssetReferences(owner.workspace)) {
      if (!reference.startsWith('project-asset:'))
        throw new Error('Portable media review asset reference is unsupported.');
      referenced.add(reference.slice('project-asset:'.length));
    }
  };
  if (review) retain(review);
  const declared = new Map(assets.map((asset) => [asset.entry.id, asset]));
  for (const id of referenced) {
    const asset = declared.get(id);
    if (!asset) throw new Error('Portable media review assets do not match the review references.');
    if (asset.videoReview) retain(asset.videoReview);
  }
  if (referenced.size !== ids.length) {
    throw new Error('Portable media review assets do not match the review references.');
  }
  return assets.length ? assets : undefined;
}

/** A multitrack root inventories each retained media owner once, irrespective of placement count. */
function validateSequenceSources(metadata: Partial<ArchiveMediaMetadata>): void {
  const review = metadata.videoReview;
  const primary = review?.primaryMediaId;
  if (!review || !primary) {
    if (metadata.reviewSources !== undefined)
      throw new Error('Unexpected portable review source inventory.');
    return;
  }
  const invalid = 'Portable review source inventory is inconsistent.';
  const linked = metadata.linkedSourceMediaId !== undefined;
  if (
    !metadata.entry ||
    !metadata.originalObjectId ||
    (linked && metadata.linkedSourceMediaId !== primary) ||
    (metadata.reviewSources !== undefined && !Array.isArray(metadata.reviewSources))
  )
    throw new Error(invalid);
  const entries = new Map<string, Partial<ArchiveMediaMetadata>>([[primary, metadata]]);
  const extras: PortableReviewSource[] = [];
  for (const raw of metadata.reviewSources ?? []) {
    if (
      !isRecord(raw) ||
      Object.keys(raw).some(
        (key) =>
          ![
            'entry',
            'originalObjectId',
            'recording',
            'projectAsset',
            'projectExport',
            'libraryMediaId',
          ].includes(key)
      )
    )
      throw new Error(invalid);
    const { libraryMediaId, ...body } = raw;
    const source = parsePortableMediaMetadata(body);
    if (
      entries.has(source.entry.id) ||
      (linked ? libraryMediaId !== source.entry.id : libraryMediaId !== undefined) ||
      source.recording?.telemetry ||
      source.recording?.eventsAttachment ||
      source.recording?.cursorAttachment
    )
      throw new Error(invalid);
    entries.set(source.entry.id, source);
    extras.push({ ...source, ...(libraryMediaId ? { libraryMediaId } : {}) });
  }
  const retained = retainedSequenceSources(review.workspace);
  if (new Set(retained.map((item) => item.mediaId)).size !== entries.size) throw new Error(invalid);
  for (const item of retained) {
    const source = item.mediaId ? entries.get(item.mediaId) : undefined;
    const media = source?.entry && parseMediaLibraryEntry({ ...source.entry, id: item.mediaId });
    const row = source?.recording?.entry ?? source?.projectAsset ?? source?.projectExport;
    const group = source?.recording?.entry.recordingGroup;
    if (
      !media ||
      !row ||
      media.lifecycle?.storageClass !== 'library' ||
      media.recordingGroup?.groupId !== group?.groupId ||
      media.recordingGroup?.startedAt !== group?.startedAt ||
      media.recordingGroup?.role !== group?.role ||
      !matchesSequenceMedia(item, media, {
        assetId: media.id,
        size: row.size,
        mimeType: row.mimeType ?? 'video/webm',
      })
    )
      throw new Error(invalid);
  }
  if (extras.length) metadata.reviewSources = extras;
  else delete metadata.reviewSources;
}

function validateRecordingMedia(metadata: Partial<ArchiveMediaMetadata>, primary?: string): void {
  const entry = metadata.entry;
  const source = entry?.source;
  if (metadata.recording === undefined && source?.kind !== 'recording') return;
  const recording = parsePortableRecording(metadata.recording);
  if (
    !recording ||
    !entry ||
    !hasMatchingRecordingIdentity(
      { ...entry, id: primary ?? metadata.linkedSourceMediaId ?? entry.id },
      recording.entry
    )
  ) {
    throw new Error('Portable recording association is invalid.');
  }
  metadata.recording = recording;
}

function parsePortableRecording(value: unknown): PortableMediaMetadata['recording'] | null {
  if (!isRecord(value) || !isRecord(value['entry']) || 'assetId' in value['entry']) return null;
  const recording = parseRecordingEntry({ ...value['entry'], assetId: 'portable' });
  if (!recording) return null;
  const rawTelemetry = value['telemetry'];
  if (
    isRecord(rawTelemetry) &&
    (Object.hasOwn(rawTelemetry, 'cursorTrajectorySnapshot') ||
      Object.hasOwn(rawTelemetry, 'recordingEventsSnapshot'))
  )
    return null;
  const telemetry =
    rawTelemetry === undefined ? undefined : parseRecordingTelemetryEntry(rawTelemetry);
  if (rawTelemetry !== undefined && (!telemetry || telemetry.recordingId !== recording.id)) {
    return null;
  }
  const attachment: unknown = value['cursorAttachment'];
  const descriptor = telemetry?.cursorTrajectory;
  if (attachment !== undefined) {
    if (
      !isPortableCursorTrajectoryAttachment(attachment) ||
      attachment.recordingId !== recording.id ||
      !descriptor ||
      Object.entries(descriptor).some(
        ([key, item]) =>
          !Object.entries(attachment.descriptor).some(
            ([other, actual]) => other === key && actual === item
          )
      )
    )
      return null;
  } else if (descriptor && descriptor.totalBlocks > 0) return null;
  const eventsAttachment: unknown = value['eventsAttachment'];
  const eventsDescriptor = telemetry?.recordingEvents;
  if (eventsAttachment !== undefined) {
    if (
      !isPortableRecordingEventsAttachment(eventsAttachment) ||
      eventsAttachment.recordingId !== recording.id ||
      !eventsDescriptor ||
      Object.entries(eventsDescriptor).some(
        ([key, item]) =>
          !Object.entries(eventsAttachment.descriptor).some(
            ([other, actual]) => other === key && actual === item
          )
      )
    )
      return null;
  } else if (eventsDescriptor && eventsDescriptor.totalBlocks > 0) return null;
  const { assetId: _localId, ...portable } = recording;
  return {
    entry: portable,
    ...(telemetry ? { telemetry } : {}),
    ...(isPortableCursorTrajectoryAttachment(attachment) ? { cursorAttachment: attachment } : {}),
    ...(isPortableRecordingEventsAttachment(eventsAttachment) ? { eventsAttachment } : {}),
  };
}

function hasMatchingRecordingIdentity(
  entry: PortableMediaMetadata['entry'],
  recording: NonNullable<PortableMediaMetadata['recording']>['entry']
): boolean {
  return (
    entry.source.kind === 'recording' &&
    entry.source.recordingId === recording.id &&
    entry.id === createRecordingMediaId(recording.id) &&
    entry.mimeType === recording.mimeType &&
    entry.size === recording.size
  );
}

function validateProjectMedia(metadata: Partial<ArchiveMediaMetadata>, primary?: string): void {
  const source = metadata.entry?.source;
  const sourceMediaId = primary ?? metadata.linkedSourceMediaId ?? metadata.entry?.id;
  if (metadata.projectAsset !== undefined || source?.kind === 'project-asset') {
    const raw: unknown = metadata.projectAsset;
    const parsed =
      isRecord(raw) && !('assetId' in raw)
        ? parseProjectAssetEntry({ ...raw, assetId: 'portable' })
        : null;
    if (
      !parsed ||
      parsed.originMediaId !== undefined ||
      source?.kind !== 'project-asset' ||
      source.projectAssetId !== parsed.id ||
      sourceMediaId !== `project-asset:${parsed.id}` ||
      metadata.entry?.mimeType !== parsed.mimeType
    ) {
      throw new Error('Portable project video asset association is invalid.');
    }
    const { assetId: _localId, ...portable } = parsed;
    metadata.projectAsset = portable;
  }
  if (metadata.projectExport !== undefined || source?.kind === 'project-export') {
    const raw: unknown = metadata.projectExport;
    const parsed =
      isRecord(raw) && !('assetId' in raw)
        ? parseProjectExportEntry({ ...raw, assetId: 'portable' })
        : null;
    if (
      !parsed ||
      source?.kind !== 'project-export' ||
      source.exportId !== parsed.id ||
      source.projectId !== parsed.projectId ||
      sourceMediaId !== `export:${parsed.id}` ||
      metadata.entry?.mimeType !== (parsed.mimeType ?? 'video/webm')
    ) {
      throw new Error('Portable project export association is invalid.');
    }
    const { assetId: _localId, ...portable } = parsed;
    metadata.projectExport = portable;
  }
}
