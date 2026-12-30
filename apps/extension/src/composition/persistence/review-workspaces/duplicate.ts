import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { QuickEditAdvancedState } from '../../../features/video/review/advanced/types';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { isSequenceVideo } from '../../../features/video/review/source-identity';
import type { ReviewDocument, ReviewSource } from '../../../features/video/review/types';
import { parseReviewSource } from '../../../features/video/review/validation';
import {
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithDurableAssetLifecycleLock } from '../infrastructure/mutation-barrier';
import { parseMediaLibraryEntry, parseMediaThumbnailEntry } from '../media-library/read-guards';
import { reviewWorkspaceUsageKeys } from '../media-library/usage-index-keys';
import { parseProjectAssetEntry } from '../projects/read-guards';
import {
  allocateVideoReviewRevision,
  captureVideoReviewInTransaction,
  assertUnusedVideoReviewIdentity,
} from '../sync-capture/capture';
import {
  collectReviewAnnotationEffectSnapshotIds,
  collectReviewAssetReferences,
} from './asset-refs';
import {
  VideoWorkspaceError,
  isRampWorkspace,
  isSequenceWorkspace,
  withVideoWorkspaceStorageFormat,
  type DuplicateVideoWorkspaceProjectRequest,
  type RampWorkspace,
  type VideoWorkspaceCopyOptions,
  type VideoWorkspace,
  type VideoWorkspaceSnapshot,
} from './contracts';
import { readVideoReviewIdentity } from './identity';
import {
  promoteReviewPrimarySourceLifecycles,
  promoteReviewSourceLifecycles,
} from './new-reference-admission';
import {
  inspectVideoWorkspace,
  parseRetainedVideoWorkspaceDraft,
  parseVideoWorkspace,
} from './parser';
import { projectCoverEntry } from './project-commands';
import { parseWorkspaceProject } from './project-metadata';
import { assertSequenceSources, retainedSequenceSources } from './sequence-sources';
import {
  readWorkspaceStorageWithInspection,
  inspectStoredWorkspace,
  replaceRampWorkspaceStorage,
  replaceWorkspaceStorage,
} from './storage';
import { readPhysicalStorageFormatVersion } from './storage-format';
import {
  readReviewWorkspaceSourceAssetId,
  runReviewWorkspaceWriteTransaction,
  type ReviewWorkspaceWriteTransaction,
} from './write-transaction';

const MAX_PROJECT_NAME_LENGTH = 256;

/** Computes a bounded copy name ("Name — copy", "Name — copy 2", ...) avoiding collisions. */
export function formatDuplicateProjectName(
  baseName: string,
  existingNames: ReadonlySet<string>,
  copyLabel = 'copy'
): string {
  const trimmedBase = baseName.trim() || 'Video project';
  const label = copyLabel.trim() || 'copy';
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? ` — ${label}` : ` — ${label} ${index}`;
    const maxBaseLength = Math.max(1, MAX_PROJECT_NAME_LENGTH - suffix.length);
    const clippedBase = trimmedBase.slice(0, maxBaseLength).trimEnd() || 'P';
    const candidate = `${clippedBase}${suffix}`;
    if (!existingNames.has(candidate)) return candidate;
  }
}

function cleanCopiedUiState(ui: QuickEditAdvancedState['ui']): QuickEditAdvancedState['ui'] {
  const { review, ...preferences } = ui;
  return review
    ? { ...structuredClone(preferences), review: { clock: review.clock, jobs: [] } }
    : structuredClone(preferences);
}

async function readExistingProjectNames(tx: ReviewWorkspaceWriteTransaction): Promise<Set<string>> {
  const heads = await tx.objectStore(VIDEO_WORKSPACES_STORE).getAll();
  const names = new Set<string>();
  for (const head of heads) {
    if (!isRecord(head)) continue;
    const project = parseWorkspaceProject(head['project']);
    if (project && project.lifecycle.trashedAt === undefined) {
      names.add(project.name.trim());
    }
  }
  return names;
}

async function verifyDuplicateProjectAssets(
  tx: ReviewWorkspaceWriteTransaction,
  duplicate: VideoWorkspace | RampWorkspace
): Promise<void> {
  const assetStore = tx.objectStore(PROJECT_ASSETS_STORE);
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const references = collectReviewAssetReferences(duplicate);
  const verified = new Map<string, NonNullable<ReturnType<typeof parseProjectAssetEntry>>>();
  for (const reference of references) {
    if (!reference.startsWith('project-asset:')) throw new VideoWorkspaceError('missing-media');
    const id = reference.slice('project-asset:'.length);
    if (!id.trim()) throw new VideoWorkspaceError('missing-media');
    const asset = parseProjectAssetEntry(await assetStore.get(id));
    if (!asset || asset.id !== id) throw new VideoWorkspaceError('missing-media');
    if (asset.originMediaId) {
      const origin = parseMediaLibraryEntry(await mediaStore.get(asset.originMediaId));
      if (!origin || origin.id !== asset.originMediaId)
        throw new VideoWorkspaceError('missing-media');
    }
    verified.set(reference, asset);
  }
  for (const snapshot of duplicate.effectSnapshots ?? []) {
    for (const resource of snapshot.assets) {
      const asset = verified.get(resource.assetId);
      if (!asset || asset.mimeType !== resource.mimeType || asset.size !== resource.byteLength)
        throw new VideoWorkspaceError('missing-media');
    }
  }
}

async function copyProjectCover(
  tx: ReviewWorkspaceWriteTransaction,
  newProjectId: string,
  previousProjectId: string,
  sourceMediaId: string,
  now: number,
  initialCover?: Blob
): Promise<void> {
  const store = tx.objectStore(THUMBNAILS_STORE);
  if (initialCover) {
    await store.put(projectCoverEntry(newProjectId, initialCover, now));
    return;
  }
  for (const candidateId of [previousProjectId, sourceMediaId]) {
    const thumbnail = parseMediaThumbnailEntry(await store.get(candidateId));
    if (
      thumbnail &&
      thumbnail.assetId === candidateId &&
      thumbnail.blob.size > 0 &&
      thumbnail.blob.size <= 1024 * 1024 &&
      /^image\/(webp|jpeg|png)$/.test(thumbnail.blob.type)
    ) {
      await store.put({ ...thumbnail, assetId: newProjectId, createdAt: now, updatedAt: now });
      return;
    }
  }
}

function validateDuplicateRequest(args: DuplicateVideoWorkspaceProjectRequest) {
  if (
    !args.aggregateId ||
    args.aggregateId.length > MAX_PROJECT_NAME_LENGTH ||
    !args.newProjectId ||
    args.newProjectId.length > MAX_PROJECT_NAME_LENGTH ||
    args.newProjectId === args.aggregateId
  )
    throw new VideoWorkspaceError('invalid');
  if (args.name !== undefined) {
    const trimmed = args.name.trim();
    if (!trimmed.length || trimmed.length > MAX_PROJECT_NAME_LENGTH)
      throw new VideoWorkspaceError('invalid');
  }
}

async function resolveDuplicateSource(
  tx: ReviewWorkspaceWriteTransaction,
  previous: VideoWorkspace | RampWorkspace,
  currentDocument: ReviewDocument,
  newProjectId: string
) {
  const sequence = previous.formatVersion === 5 || previous.formatVersion === 7;
  let sourceMediaId: string;
  let sourceAssetId: string;
  let source: ReviewSource;
  if (sequence) {
    await assertSequenceSources(tx, previous, previous);
    const carrier =
      currentDocument.sequence?.sources.find(isSequenceVideo) ??
      currentDocument.sequence?.sources[0];
    if (!carrier?.mediaId) throw new VideoWorkspaceError('invalid');
    const parsedCarrier = parseReviewSource(carrier);
    if (!parsedCarrier) throw new VideoWorkspaceError('invalid');
    sourceMediaId = carrier.mediaId;
    sourceAssetId = carrier.assetId;
    source = parsedCarrier;
  } else {
    sourceMediaId = previous.sourceMediaId ?? previous.aggregateId;
    sourceAssetId = previous.sourceAssetId;
    if (sourceAssetId !== (await readReviewWorkspaceSourceAssetId(tx, sourceMediaId)))
      throw new VideoWorkspaceError('changed-source');
    source = structuredClone(previous.source);
  }

  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(sourceMediaId)
  );
  if (
    !media ||
    media.lifecycle?.trashedAt !== undefined ||
    (!sequence && !media.mimeType.startsWith('video/'))
  )
    throw new VideoWorkspaceError('missing-media');

  const sourceKind = media.source.kind === 'project-export' ? 'export' : media.source.kind;
  const prefix = `${sourceKind}:quick-project:`;
  if (
    !newProjectId.startsWith(prefix) ||
    newProjectId.length === prefix.length ||
    newProjectId === media.id ||
    (await tx.objectStore(MEDIA_LIBRARY_STORE).get(newProjectId)) !== undefined
  )
    throw new VideoWorkspaceError('invalid');
  return { sourceMediaId, sourceAssetId, source, filename: media.filename };
}

async function buildDuplicateDocument(
  tx: ReviewWorkspaceWriteTransaction,
  previous: VideoWorkspace | RampWorkspace,
  currentDocument: ReviewDocument,
  carrier: Awaited<ReturnType<typeof resolveDuplicateSource>>,
  args: VideoWorkspaceCopyOptions,
  generation: string
): Promise<Omit<VideoWorkspace, 'formatVersion'> & { baseline: ReviewDocument }> {
  const { sourceMediaId, sourceAssetId, source, filename } = carrier;
  const existingNames = await readExistingProjectNames(tx);
  const baseName = previous.project?.name ?? filename ?? previous.aggregateId;
  const name =
    args.name !== undefined
      ? args.name.trim()
      : formatDuplicateProjectName(baseName, existingNames, args.copyLabel);

  const now = Math.max(Date.now(), previous.createdAt + 1, previous.updatedAt);
  const baseline: ReviewDocument = structuredClone(currentDocument);
  const advanced: QuickEditAdvancedState = {
    ...structuredClone(currentDocument.advancedContent),
    ui: cleanCopiedUiState(previous.advanced.ui),
  };
  const referencedEffectIds = collectReviewAnnotationEffectSnapshotIds({
    advanced,
    history: [],
    baseline,
  });
  const effectSnapshots =
    referencedEffectIds.size > 0
      ? structuredClone(
          (previous.effectSnapshots ?? []).filter((snapshot) =>
            referencedEffectIds.has(snapshot.id)
          )
        )
      : undefined;

  return {
    aggregateId: args.newProjectId,
    generation,
    sourceMediaId,
    project: {
      name,
      lifecycle: { storageClass: 'library', savedAt: now, updatedAt: now },
    },
    baseline,
    source,
    sourceAssetId,
    ...(effectSnapshots !== undefined ? { effectSnapshots } : {}),
    revision: await allocateVideoReviewRevision(tx, args.newProjectId, 1),
    history: [],
    cursor: 0,
    advanced,
    createdAt: now,
    updatedAt: now,
  };
}

async function retainDuplicateSources(
  tx: ReviewWorkspaceWriteTransaction,
  duplicate: VideoWorkspace | RampWorkspace,
  sourceMediaId: string
) {
  const now = duplicate.createdAt;
  if (duplicate.formatVersion === 5 || duplicate.formatVersion === 7) {
    await assertSequenceSources(tx, duplicate);
    const promotedMedia = new Set<string>();
    for (const item of retainedSequenceSources(duplicate)) {
      if (!item.mediaId || promotedMedia.has(item.mediaId)) continue;
      await promoteReviewPrimarySourceLifecycles(
        item.mediaId,
        {
          media: tx.objectStore(MEDIA_LIBRARY_STORE),
          recordings: tx.objectStore(STORE_NAME),
        },
        now
      );
      promotedMedia.add(item.mediaId);
    }
  } else {
    await promoteReviewPrimarySourceLifecycles(
      sourceMediaId,
      {
        media: tx.objectStore(MEDIA_LIBRARY_STORE),
        recordings: tx.objectStore(STORE_NAME),
      },
      now
    );
  }

  await verifyDuplicateProjectAssets(tx, duplicate);
  await promoteReviewSourceLifecycles(
    duplicate,
    {
      assets: tx.objectStore(PROJECT_ASSETS_STORE),
      media: tx.objectStore(MEDIA_LIBRARY_STORE),
      recordings: tx.objectStore(STORE_NAME),
    },
    { assets: new Map(), libraryAudioClaims: [] }
  );
}

/**
 * Creates an independent, editable copy of a saved video project in one strict write transaction.
 * Preserves the original project without mutating it, resets history to the current replayed
 * document baseline, assigns a fresh identity and generation, and retains all active sources,
 * assets, and effect snapshots independently of the original.
 */
export async function duplicateVideoWorkspaceProject(
  args: DuplicateVideoWorkspaceProjectRequest
): Promise<VideoWorkspaceSnapshot> {
  validateDuplicateRequest(args);
  const hasExpectedGeneration = 'expectedGeneration' in args;

  return runWithDurableAssetLifecycleLock((lifecyclePermit) =>
    runReviewWorkspaceWriteTransaction(lifecyclePermit, async (tx) => {
      const { storage, inspected } = await readWorkspaceStorageWithInspection(
        tx,
        args.aggregateId,
        'retained'
      );
      if (storage.logical === undefined) throw new VideoWorkspaceError('conflict');
      const admitted = inspected ?? inspectStoredWorkspace(storage);
      if (!admitted.workspace || !admitted.document)
        throw new VideoWorkspaceError('invalid', admitted.failure ?? undefined);
      const previous = admitted.workspace;
      const currentDocument = admitted.document;
      if (previous.aggregateId !== args.aggregateId)
        throw new VideoWorkspaceError('invalid', {
          check: 'workspace-identity',
          reason: 'invalid',
        });
      if (previous.project?.lifecycle.trashedAt !== undefined)
        throw new VideoWorkspaceError('conflict');
      if (
        args.expectedSourceAssetId !== undefined &&
        previous.sourceAssetId !== args.expectedSourceAssetId
      )
        throw new VideoWorkspaceError('conflict');
      if (hasExpectedGeneration && previous.generation !== args.expectedGeneration)
        throw new VideoWorkspaceError('conflict');

      if (isRampWorkspace(previous)) {
        if (
          !hasExpectedGeneration ||
          (args.expectedRevision !== undefined && args.expectedRevision !== previous.revision) ||
          (await readVideoReviewIdentity(tx, 'restored-project', args.newProjectId)) !== null ||
          (await readVideoReviewIdentity(tx, 'retired-project', args.newProjectId)) !== null
        )
          throw new VideoWorkspaceError('conflict');
        const draft: unknown = await tx
          .objectStore(VIDEO_WORKSPACE_DRAFTS_STORE)
          .get(args.aggregateId);
        if (
          draft !== undefined &&
          parseRetainedVideoWorkspaceDraft(draft, previous)?.aggregateId !== args.aggregateId
        )
          throw new VideoWorkspaceError('invalid');
      }
      const carrier = await resolveDuplicateSource(
        tx,
        previous,
        currentDocument,
        args.newProjectId
      );
      const { sourceMediaId, sourceAssetId } = carrier;
      const existingRead = await readWorkspaceStorageWithInspection(
        tx,
        args.newProjectId,
        'retained'
      );
      if (existingRead.storage.logical !== undefined) {
        const existingAdmitted =
          existingRead.inspected ?? inspectStoredWorkspace(existingRead.storage);
        const existing = existingAdmitted.workspace;
        if (
          !existing ||
          !existingAdmitted.document ||
          existing.aggregateId !== args.newProjectId ||
          existing.sourceMediaId !== sourceMediaId ||
          existing.sourceAssetId !== sourceAssetId ||
          isSequenceWorkspace(existing) !== isSequenceWorkspace(previous) ||
          isRampWorkspace(existing) !== isRampWorkspace(previous) ||
          (isRampWorkspace(previous) && existing.generation !== args.newProjectId) ||
          existing.project?.lifecycle.trashedAt !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        const rawDraft: unknown = await tx
          .objectStore(VIDEO_WORKSPACE_DRAFTS_STORE)
          .get(args.newProjectId);
        const draft =
          rawDraft === undefined ? null : parseRetainedVideoWorkspaceDraft(rawDraft, existing);
        if (rawDraft !== undefined && (!draft || draft.aggregateId !== args.newProjectId))
          throw new VideoWorkspaceError('invalid', { check: 'draft', reason: 'invalid' });
        return withVideoWorkspaceStorageFormat(
          { workspace: existing, draft },
          readPhysicalStorageFormatVersion(existingRead.storage.head)
        );
      }

      if (args.expectedRevision !== undefined && previous.revision !== args.expectedRevision)
        throw new VideoWorkspaceError('conflict');
      if ((await readVideoReviewIdentity(tx, 'retired-project', args.newProjectId)) !== null)
        throw new VideoWorkspaceError('conflict');
      try {
        await assertUnusedVideoReviewIdentity(tx, args.newProjectId);
      } catch {
        throw new VideoWorkspaceError('conflict');
      }

      if (isRampWorkspace(previous)) {
        // The UI allocates a unique destination per command and reuses it only for acknowledgement retries.
        if (
          (await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(args.newProjectId)) !==
            undefined ||
          (await tx.objectStore(THUMBNAILS_STORE).get(args.newProjectId)) !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        const workspace = await writeRampWorkspaceCopy(
          tx,
          previous,
          args,
          args.newProjectId,
          carrier
        );
        await captureVideoReviewInTransaction(tx, workspace.aggregateId);
        return withVideoWorkspaceStorageFormat(
          { workspace, draft: null },
          workspace.formatVersion === 7 ? 10 : 9
        );
      }
      const copy = await buildDuplicateDocument(
        tx,
        previous,
        currentDocument,
        carrier,
        args,
        crypto.randomUUID()
      );
      const candidate: VideoWorkspace = {
        ...copy,
        formatVersion: previous.formatVersion === 5 ? 5 : 4,
      };
      const duplicate = parseVideoWorkspace(candidate);
      if (!duplicate) throw new VideoWorkspaceError('invalid');

      await retainDuplicateSources(tx, duplicate, sourceMediaId);
      const storageFormatVersion = await replaceWorkspaceStorage(
        tx,
        duplicate,
        reviewWorkspaceUsageKeys(duplicate, copy.baseline),
        copy.baseline
      );
      await copyProjectCover(
        tx,
        duplicate.aggregateId,
        previous.aggregateId,
        sourceMediaId,
        duplicate.createdAt,
        args.initialCover
      );
      await captureVideoReviewInTransaction(tx, duplicate.aggregateId);

      return withVideoWorkspaceStorageFormat(
        { workspace: duplicate, draft: null },
        storageFormatVersion
      );
    })
  );
}

/** The full-snapshot owner has checked the opening and reserved an empty target in this transaction. */
export async function writeRampWorkspaceCopy(
  tx: ReviewWorkspaceWriteTransaction,
  previous: RampWorkspace,
  args: VideoWorkspaceCopyOptions,
  generation: string,
  resolved?: Awaited<ReturnType<typeof resolveDuplicateSource>>
): Promise<RampWorkspace> {
  validateDuplicateRequest({ ...args, aggregateId: previous.aggregateId });
  const { document } = inspectVideoWorkspace(previous, readSpeedRamps);
  if (!document) throw new VideoWorkspaceError('invalid');
  const carrier =
    resolved ?? (await resolveDuplicateSource(tx, previous, document, args.newProjectId));
  const copy = await buildDuplicateDocument(tx, previous, document, carrier, args, generation);
  const { workspace } = inspectVideoWorkspace(
    { ...copy, formatVersion: previous.formatVersion },
    readSpeedRamps
  );
  if (!workspace) throw new VideoWorkspaceError('invalid');
  await retainDuplicateSources(tx, workspace, carrier.sourceMediaId);
  const stored = await replaceRampWorkspaceStorage(tx, workspace);
  await copyProjectCover(
    tx,
    stored.aggregateId,
    previous.aggregateId,
    carrier.sourceMediaId,
    stored.createdAt,
    args.initialCover
  );
  return stored;
}
