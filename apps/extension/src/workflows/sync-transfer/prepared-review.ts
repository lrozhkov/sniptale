import { sameReviewVideoContainer } from '../../features/video/review/validation';
import { sameSequenceContainer } from '../../features/video/review/source-identity';
import { parseAssetRef, type AssetRef } from '../../composition/persistence/assets';
import {
  parseMediaLibraryEntry,
  parseMediaThumbnailEntry,
} from '../../composition/persistence/media-library/read-guards';
import {
  prepareRampReviewRestore,
  isPortableRampReview,
  prepareVideoReviewRestore,
  type RestoredSequenceSource,
} from '../../composition/persistence/review-workspaces/backup-restore';
import { encodePortableReviewAssetRefs } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  type SequenceOriginal,
  matchesSequenceMedia,
  retainedSequenceSources,
  sequenceCarrier,
} from '../../composition/persistence/review-workspaces/sequence-sources';
import type { ApplyPreparedVideoProjectRevisionInput } from '../../composition/persistence/sync-capture/apply-video-project';
import {
  parsePreparedVideoReviewReplicaRoot,
  type PreparedVideoReviewReplicaRoot,
} from '../../composition/persistence/sync-capture/prepared-review';
import { MAX_CAPTURE_ROWS } from '../../composition/persistence/sync-capture/contracts';
import { readSpeedRamps, type RampFormat } from '../../features/video/review/speed-ramp-storage';
import type { ArchiveMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import { preparePortableVideoProjectAsset } from '../media-hub-backup/v6/root-codecs/projects';
import { verifyPreparedMediaReviewAnnotations } from '../media-hub-backup/v6/root-publication/media-review-assets';

/** Admit the existing backup carrier as saved review state, separate from its real Library source. */
export function validatePortableVideoReviewMetadata(
  metadata: ArchiveMediaMetadata,
  sourceMediaId: string,
  reader?: RampFormat
): void {
  const review = metadata.videoReview;
  const multitrack = review?.workspace.formatVersion === 5 || review?.workspace.formatVersion === 7;
  const linked = review?.workspace.formatVersion === 6 || review?.workspace.formatVersion === 7;
  const media = parseMediaLibraryEntry(
    multitrack || linked ? { ...metadata.entry, id: sourceMediaId } : metadata.entry
  );
  if (linked) {
    const group = metadata.recording?.entry.recordingGroup;
    if (
      reader !== readSpeedRamps ||
      metadata.thumbnail !== undefined ||
      metadata.linkedSourceMediaId !== sourceMediaId ||
      media?.recordingGroup?.groupId !== group?.groupId ||
      media?.recordingGroup?.startedAt !== group?.startedAt ||
      media?.recordingGroup?.role !== group?.role
    )
      throw new Error('Portable review recording differs from its linked source.');
  }
  const carrier = multitrack ? sequenceCarrier(review.workspace) : undefined;
  const facts = multitrack ? carrier : review?.workspace.source;
  const microphone =
    carrier?.recording?.role === 'microphone' &&
    media?.source.kind === 'recording' &&
    media.recordingGroup?.role === 'microphone';
  const sourcePrefix =
    media?.source.kind === 'recording'
      ? 'recording:'
      : media?.source.kind === 'project-export'
        ? 'export:'
        : 'project-asset:';
  const child =
    media?.source.kind === 'recording'
      ? metadata.recording?.entry
      : media?.source.kind === 'project-export'
        ? metadata.projectExport
        : metadata.projectAsset;
  if (
    !sourceMediaId.startsWith(sourcePrefix) ||
    sourceMediaId.length <= sourcePrefix.length ||
    sourceMediaId.length > 256 ||
    !media ||
    !['project-asset', 'project-export', 'recording'].includes(media.source.kind) ||
    (media.kind !== 'video' &&
      !(media.kind === 'audio' && microphone) &&
      !(media.kind === 'export' && media.source.kind === 'project-export') &&
      !(media.source.kind === 'recording' && media.kind === 'recording')) ||
    (!microphone && !media.mimeType.startsWith('video/')) ||
    media.lifecycle?.storageClass !== 'library' ||
    media.blob !== undefined ||
    (media.source.kind === 'project-asset' &&
      (media.recordingMetadata !== undefined || media.recordingGroup !== undefined)) ||
    !child ||
    child.size !== media.size ||
    !review?.workspace.project ||
    review.workspace.aggregateId !== metadata.entry.id ||
    (multitrack && review.primaryMediaId !== sourceMediaId) ||
    !facts ||
    !(carrier
      ? sameSequenceContainer(carrier, media.mimeType)
      : sameReviewVideoContainer(facts.mimeType, media.mimeType)) ||
    facts.size !== media.size ||
    (metadata.reviewSources?.length ?? 0) >= MAX_CAPTURE_ROWS ||
    (metadata.reviewAssets?.length ?? 0) > MAX_CAPTURE_ROWS
  )
    throw new Error('Unsupported portable video review root or source binding.');
  if (metadata.thumbnail) {
    const { objectId: _objectId, ...thumbnail } = metadata.thumbnail;
    if (!parseMediaThumbnailEntry({ ...thumbnail, assetId: metadata.entry.id, blob: new Blob() }))
      throw new Error('Invalid portable video review thumbnail.');
  }
  for (const asset of metadata.reviewAssets ?? [])
    if (!asset.libraryMediaId && asset.publishToLibrary !== false)
      throw new Error('Portable video review resources must remain private.');
  const reviews = [
    review,
    ...(metadata.reviewAssets ?? []).flatMap((asset) =>
      asset.videoReview ? [asset.videoReview] : []
    ),
  ];
  for (const owner of reviews)
    for (const snapshot of owner.workspace.effectSnapshots ?? [])
      for (const resource of snapshot.assets) {
        const asset = metadata.reviewAssets?.find(
          (item) => `project-asset:${item.entry.id}` === resource.assetId
        );
        if (
          !asset ||
          asset.entry.size !== resource.byteLength ||
          asset.entry.mimeType !== resource.mimeType
        )
          throw new Error(
            'Portable review annotation resource metadata differs from its declaration.'
          );
      }
}

function bindSequenceSources(
  metadata: ArchiveMediaMetadata,
  dependencies: ApplyPreparedVideoProjectRevisionInput['dependencies'],
  refFor: (id: string) => AssetRef
) {
  const review = metadata.videoReview!;
  const materials = new Map((metadata.reviewSources ?? []).map((item) => [item.entry.id, item]));
  if (review.primaryMediaId) materials.set(review.primaryMediaId, metadata);
  const originals = new Map<string, SequenceOriginal>();
  const sources = new Map<string, RestoredSequenceSource>();
  for (const item of retainedSequenceSources(review.workspace)) {
    const dependency = dependencies.find((value) => value.entry.id === item.mediaId);
    const material = item.mediaId && materials.get(item.mediaId);
    const ref = material && parseAssetRef(refFor(material.originalObjectId));
    if (
      !item.mediaId ||
      !material ||
      !dependency ||
      !ref ||
      JSON.stringify(parseAssetRef(dependency.ref)) !== JSON.stringify(ref) ||
      !matchesSequenceMedia({ ...item, assetId: ref.assetId }, dependency.entry, ref)
    )
      throw new Error('Review material differs from its admitted source dependency.');
    const { entry } = dependency;
    originals.set(item.mediaId, {
      media: entry,
      ref,
      recordingGroup: material.recording?.entry.recordingGroup,
    });
    sources.set(item.mediaId, {
      mediaId: entry.id,
      assetId: ref.assetId,
      ...(entry.source.kind === 'recording' ? { recordingId: entry.source.recordingId } : {}),
      ...(entry.recordingGroup ? { groupId: entry.recordingGroup.groupId } : {}),
    });
  }
  return { sequenceSources: sources, originals };
}

/** Rebind verified objects to admitted dependencies and persist private identities in one journal root. */
export async function preparePortableVideoReviewRoot(args: {
  metadata: ArchiveMediaMetadata;
  sourceMediaId: string;
  dependencies: ApplyPreparedVideoProjectRevisionInput['dependencies'];
  expectedLocalGeneration: number;
  omitPresentation?: boolean;
  refFor: (objectId: string) => AssetRef;
}): Promise<PreparedVideoReviewReplicaRoot> {
  const portable = args.metadata.videoReview;
  if (!portable) throw new Error('Review project is missing.');
  const linked = isPortableRampReview(portable);
  validatePortableVideoReviewMetadata(
    args.metadata,
    args.sourceMediaId,
    linked ? readSpeedRamps : undefined
  );
  const source = args.dependencies.find((dependency) => dependency.entry.id === args.sourceMediaId);
  const sourceRef = parseAssetRef(source?.ref);
  const originalRef = parseAssetRef(args.refFor(args.metadata.originalObjectId));
  if (
    !source ||
    !sourceRef ||
    !originalRef ||
    source.entry.source.kind !== args.metadata.entry.source.kind ||
    (linked &&
      (source.entry.recordingGroup?.groupId !== args.metadata.entry.recordingGroup?.groupId ||
        source.entry.recordingGroup?.role !== args.metadata.entry.recordingGroup?.role ||
        source.entry.recordingGroup?.startedAt !==
          args.metadata.entry.recordingGroup?.startedAt)) ||
    !(
      (source.entry.source.kind === 'project-asset' &&
        source.entry.id === `project-asset:${source.entry.source.projectAssetId}`) ||
      (source.entry.source.kind === 'recording' &&
        source.entry.id === `recording:${source.entry.source.recordingId}`) ||
      (source.entry.source.kind === 'project-export' &&
        source.entry.id === `export:${source.entry.source.exportId}`)
    ) ||
    (source.entry.kind !== 'video' &&
      !(
        source.entry.kind === 'audio' &&
        source.entry.source.kind === 'recording' &&
        source.entry.recordingGroup?.role === 'microphone' &&
        args.metadata.entry.recordingGroup?.role === 'microphone'
      ) &&
      !(source.entry.kind === 'export' && source.entry.source.kind === 'project-export') &&
      !(source.entry.source.kind === 'recording' && source.entry.kind === 'recording')) ||
    source.entry.mimeType !== args.metadata.entry.mimeType ||
    source.entry.size !== args.metadata.entry.size ||
    sourceRef.size !== source.entry.size ||
    sourceRef.mimeType !== source.entry.mimeType ||
    JSON.stringify(sourceRef) !== JSON.stringify(originalRef)
  )
    throw new Error('Portable review original differs from its admitted source dependency.');
  const resources = args.metadata.reviewAssets ?? [];
  const assetIds = new Map(
    resources.map((asset): [string, string] => {
      if (asset.libraryMediaId) {
        const dependency = args.dependencies.find((item) => item.entry.id === asset.libraryMediaId);
        if (!dependency || dependency.entry.source.kind !== 'project-asset')
          throw new Error('Portable review resource dependency is missing or unsupported.');
        return [asset.entry.id, dependency.entry.source.projectAssetId];
      }
      return [
        asset.entry.id,
        args.expectedLocalGeneration > 0 ? crypto.randomUUID() : asset.entry.id,
      ];
    })
  );
  const assets = resources.map((asset) => {
    const ref = parseAssetRef(args.refFor(asset.objectId));
    if (!ref || ref.size !== asset.entry.size || ref.mimeType !== asset.entry.mimeType)
      throw new Error('Portable review resource metadata differs from its verified object.');
    const entry = preparePortableVideoProjectAsset({
      entry: asset.entry,
      id: assetIds.get(asset.entry.id),
      originalRef: ref,
    });
    if (asset.libraryMediaId) {
      const dependency = args.dependencies.find((item) => item.entry.id === asset.libraryMediaId);
      if (
        !dependency ||
        dependency.entry.source.kind !== 'project-asset' ||
        dependency.entry.id !== `project-asset:${entry.id}` ||
        dependency.entry.size !== entry.size ||
        dependency.entry.mimeType !== entry.mimeType ||
        JSON.stringify(parseAssetRef(dependency.ref)) !== JSON.stringify(ref)
      )
        throw new Error('Borrowed portable review resource differs from admitted target bytes.');
    }
    return {
      entry,
      ref,
      filename: asset.filename,
      ...(asset.libraryMediaId ? { reusePublished: true } : {}),
      ...(asset.videoReview
        ? {
            videoReview: preparePortableAssetReview(
              asset.videoReview,
              asset.entry.id,
              entry.id,
              ref.assetId,
              assetIds
            ),
          }
        : {}),
    };
  });
  const aggregateId = args.metadata.entry.id;
  const { sequenceSources, originals } = bindSequenceSources(
    args.metadata,
    args.dependencies,
    args.refFor
  );
  const target = {
    sourceAggregateId: aggregateId,
    targetAggregateId: aggregateId,
    sourceAssetId: sourceRef.assetId,
    assetIdMap: assetIds,
    ...(args.metadata.entry.source.kind === 'recording' && source.entry.source.kind === 'recording'
      ? {
          recordingIdMap: new Map([
            [args.metadata.entry.source.recordingId, source.entry.source.recordingId],
          ]),
        }
      : {}),
  };
  const review = linked
    ? prepareRampReviewRestore({
        ...target,
        review: encodePortableReviewAssetRefs(portable),
        originals,
      })
    : prepareVideoReviewRestore({ ...target, review: portable, sequenceSources });
  if (aggregateId !== args.sourceMediaId) review.workspace.sourceMediaId = args.sourceMediaId;
  const thumbnail = args.omitPresentation ? undefined : args.metadata.thumbnail;
  const root = parsePreparedVideoReviewReplicaRoot({
    review,
    sourceMediaId: args.sourceMediaId,
    assets,
    ...(thumbnail
      ? {
          thumbnail: {
            entry: {
              assetId: aggregateId,
              createdAt: thumbnail.createdAt,
              updatedAt: thumbnail.updatedAt,
              width: thumbnail.width,
              height: thumbnail.height,
              ...('generatorVersion' in thumbnail
                ? { generatorVersion: thumbnail.generatorVersion }
                : {}),
            },
            ref: args.refFor(thumbnail.objectId),
          },
        }
      : {}),
  });
  await verifyPreparedMediaReviewAnnotations(root.review, root.assets);
  for (const asset of root.assets)
    if (asset.videoReview)
      await verifyPreparedMediaReviewAnnotations(asset.videoReview, root.assets);
  return root;
}

/** Restore a private asset review with its remapped native asset identity. */
export function preparePortableAssetReview(
  review: Parameters<typeof prepareVideoReviewRestore>[0]['review'],
  sourceId: string,
  targetId: string,
  sourceAssetId: string,
  assetIdMap: Map<string, string>
) {
  return prepareVideoReviewRestore({
    review,
    sourceAggregateId: `project-asset:${sourceId}`,
    targetAggregateId: `project-asset:${targetId}`,
    sourceAssetId,
    assetIdMap,
  });
}
