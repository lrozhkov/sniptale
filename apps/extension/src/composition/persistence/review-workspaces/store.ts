import { sequenceDuration } from '../../../features/video/review/montage/clock';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  materializeAndInspectWorkspaceStorage,
  readPhysicalStorageFormatVersion,
  readTransientStorageFormat,
} from './storage-format';
import { isSequenceVideo } from '../../../features/video/review/source-identity';
import { captureCheckpointReceiptInTransaction } from '../sync-capture/checkpoints';
import type { SyncCheckpointReceipt } from '../sync-capture/contracts';
import {
  captureVideoReviewInTransaction,
  readEnabledCaptureProfile,
  allocateVideoReviewRevision,
  assertUnusedVideoReviewIdentity,
} from '../sync-capture/capture';
import { createSequence } from '../../../features/video/review/montage/clips';
import type { ReviewSequence, SequenceSource } from '../../../features/video/review/montage/model';
import { assertSequenceSources, retainedSequenceSources } from './sequence-sources';
import { materializeVideoWorkspaceProject } from './project-metadata';
import { moveReviewWorkspaceCursor, resolveReviewWorkspaceHistoryCursor } from './history-cursor';
import type { MediaLibraryEntry } from '../media-library/contracts';
import type { PhysicalDeleteAssetOperation } from '../assets';
import { enqueuePrivateSourceRetirement } from '../assets/private-source-retention';
import {
  readWorkspaceStorage,
  readWorkspaceStorageWithInspection,
  replaceRampWorkspaceStorage,
  inspectStoredWorkspace,
  replaceWorkspaceStorage,
  writeWorkspaceStorage,
  type WorkspaceStorageRead,
} from './storage';
import { reviewWorkspaceUsageKeys } from '../media-library/usage-index-keys';
import {
  sameReviewWorkspaceValue,
  compactVideoWorkspaceHistory,
  retainedWorkspaceReplacementStart,
} from './history-retention';
import {
  parseVideoWorkspaceTypingChange,
  prepareVideoWorkspaceTyping,
  withoutVideoWorkspaceTyping,
} from './typing';
import { collectReviewAssetReferences, pruneReviewAnnotationEffectSnapshots } from './asset-refs';
import {
  parseReviewAnnotationEffectSnapshots,
  mergeReviewAnnotationEffectSnapshots,
} from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { createNewWorkspacePresentationSettings } from '../../../features/video/review/advanced/presentation';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  runWithDurableAssetLifecycleLock,
  type DurableAssetLifecyclePermit,
} from '../infrastructure/mutation-barrier';
import {
  admitAndPromoteReviewSources,
  promoteReviewSourceLifecycles,
  promoteReviewPrimarySourceLifecycles,
  type ReviewReadySources,
} from './new-reference-admission';
import { projectCoverEntry } from './project-commands';
import {
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  THUMBNAILS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core';
import { parseMediaLibraryEntry, parseMediaThumbnailEntry } from '../media-library/read-guards';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import {
  parseReviewOperation,
  parseReviewSource,
  type ReviewOperationLifetime,
} from '../../../features/video/review/validation';
import { loadQuickEditAdvancedState } from '../../../features/video/review/advanced/validation';
import type {
  ReviewDocument,
  ReviewOperation,
  ReviewHistoryMove,
  ReviewSource,
} from '../../../features/video/review/types';
import {
  VideoWorkspaceError,
  withVideoWorkspaceStorageFormat,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspace,
  isRampStorageVersion,
  isRampWorkspace,
  isSequenceWorkspace,
  type RampWorkspace,
  type PreparedRampWorkspaceCopy,
  type VideoWorkspaceCopyOptions,
  type RampWorkspaceOpening,
  type RampWorkspaceSnapshot,
  type VideoWorkspaceAtomicDeltaStep,
  type VideoWorkspaceDeltaAck,
  type VideoWorkspaceDeltaOperation,
  type VideoWorkspaceOpening,
  type VideoReviewOriginalIdentity,
  type VideoWorkspaceSnapshot,
  type VideoWorkspaceStorageFormatVersion,
  type VideoWorkspaceProjectCreationAcknowledgement,
} from './contracts';
export {
  VideoWorkspaceError,
  withVideoWorkspaceStorageFormat,
  type PublishVideoWorkspaceDeltaRequest,
  type VideoWorkspaceAtomicDeltaStep,
  type VideoWorkspaceDeltaAck,
  type VideoWorkspaceDeltaOperation,
  type VideoWorkspaceStorageFormatVersion,
};
export { publishVideoWorkspaceDelta } from './delta-publication';
import { writeRampWorkspaceCopy } from './duplicate';
export { duplicateVideoWorkspaceProject, formatDuplicateProjectName } from './duplicate';
import {
  inspectVideoWorkspace,
  workspaceOperationDuration,
  parseAdmittedVideoWorkspace,
  parseVideoWorkspace,
  parseVideoWorkspaceDraft,
  parseRetainedVideoWorkspaceDraft,
  prepareCanonicalVideoWorkspaceAppend,
  prepareCanonicalWarmVideoWorkspaceSave,
  takeAdmittedVideoWorkspaceDocument,
} from './parser';
import { readVideoReviewIdentity, readVideoReviewRetiredRevision } from './identity';
import {
  REVIEW_WORKSPACE_WRITE_STORES as stores,
  prepareFullReviewSources,
  prepareReviewWorkspaceReadySources,
  readReviewWorkspaceSourceAssetId as readSourceAssetId,
  runReviewWorkspaceWriteTransaction,
  type ReviewWorkspaceTransaction as Transaction,
  type ReviewWorkspaceWriteTransaction as WriteTransaction,
} from './write-transaction';

function preserveTransientStorageFormat<T extends object>(
  target: T,
  storageFormatVersion: VideoWorkspaceStorageFormatVersion | undefined
): T {
  if (storageFormatVersion === undefined) return target;
  Object.defineProperty(target, 'storageFormatVersion', {
    value: storageFormatVersion,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return target;
}

function completeDocumentBaseline(workspace: VideoWorkspace): ReviewDocument {
  const baseline = reviewDocumentBaseline(workspace);
  return 'advancedContent' in baseline
    ? baseline
    : {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: baseline,
      };
}

function promoteCompleteVideoWorkspace(
  workspace: VideoWorkspace,
  sourceName: string
): VideoWorkspace & { formatVersion: 4; baseline: ReviewDocument } {
  const materialized = materializeVideoWorkspaceProject(workspace, sourceName);
  return {
    ...materialized,
    formatVersion: 4,
    baseline: completeDocumentBaseline(materialized),
  };
}

type AdmittedWorkspaceSnapshot = {
  snapshot: VideoWorkspaceSnapshot;
  document: ReviewDocument;
  storage: WorkspaceStorageRead;
};

type WrittenWorkspace = {
  workspace: VideoWorkspace;
  storageFormatVersion: VideoWorkspaceStorageFormatVersion;
};

function readRetainedDraft(rawDraft: unknown, workspace: VideoWorkspace | RampWorkspace) {
  const draft =
    rawDraft === undefined ? null : parseRetainedVideoWorkspaceDraft(rawDraft, workspace);
  if (rawDraft !== undefined && (!draft || draft.aggregateId !== workspace.aggregateId)) {
    throw new VideoWorkspaceError('invalid', { check: 'draft', reason: 'invalid' });
  }
  return draft;
}

async function readSnapshot(
  tx: Transaction,
  aggregateId: string,
  operationLifetime: ReviewOperationLifetime = 'retained',
  alignWith?: VideoWorkspace
): Promise<AdmittedWorkspaceSnapshot | null> {
  const { storage, inspected } = await readWorkspaceStorageWithInspection(
    tx,
    aggregateId,
    operationLifetime,
    alignWith
  );
  const raw = storage.logical;
  const rawDraft: unknown = await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(aggregateId);
  if (raw === undefined && rawDraft === undefined) return null;
  const { workspace, document, failure } =
    inspected ?? inspectStoredWorkspace(storage, operationLifetime, alignWith);
  if (!workspace || !document) throw new VideoWorkspaceError('invalid', failure ?? undefined);
  if (workspace.aggregateId !== aggregateId)
    throw new VideoWorkspaceError('invalid', { check: 'workspace-identity', reason: 'invalid' });
  const draft = readRetainedDraft(rawDraft, workspace);
  if (isSequenceWorkspace(workspace)) {
    await assertSequenceSources(tx, workspace, workspace);
  } else if (
    workspace.sourceAssetId !==
    (await readSourceAssetId(tx, workspace.sourceMediaId ?? aggregateId))
  ) {
    throw new VideoWorkspaceError('changed-source');
  }
  return {
    snapshot: withVideoWorkspaceStorageFormat(
      { workspace, draft },
      readPhysicalStorageFormatVersion(storage.head)
    ),
    document,
    storage,
  };
}

/** Checks the selected source inside the consuming project's publication transaction. */
export async function assertVideoWorkspaceUnchanged(
  tx: Transaction,
  expected: VideoWorkspace
): Promise<void> {
  const current = await readSnapshot(tx, expected.aggregateId);
  if (!current || !sameReviewWorkspaceValue(current.snapshot.workspace, expected))
    throw new VideoWorkspaceError('conflict');
}

/** Recheck an original that has no saved Quick Edit project in the consumer's native transaction. */
export async function assertVideoReviewOriginalCurrent(
  tx: Transaction,
  original: VideoReviewOriginalIdentity,
  expectedSourceAssetId: string
): Promise<void> {
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(original.mediaId)
  );
  if (
    !media ||
    media.id !== original.mediaId ||
    media.createdAt !== original.createdAt ||
    media.lifecycle?.trashedAt !== undefined ||
    (await readVideoReviewIdentity(tx, 'original', original.mediaId)) !== original.generation
  )
    throw new VideoWorkspaceError('conflict');
  if ((await readSourceAssetId(tx, original.mediaId)) !== expectedSourceAssetId)
    throw new VideoWorkspaceError('changed-source');
}

/** Read-only recovery: missing is distinct from invalid and never repairs durable content. */
export async function readVideoWorkspace(
  aggregateId: string
): Promise<VideoWorkspaceSnapshot | null> {
  const db = await initDB();
  const tx = db.transaction(stores, 'readonly');
  const admitted = await readSnapshot(tx, aggregateId);
  await tx.done;
  return admitted?.snapshot ?? null;
}

async function mutate<T extends object>(
  aggregateId: string,
  operation: (
    tx: WriteTransaction,
    prepared: ReviewReadySources,
    physicalDelete: PhysicalDeleteAssetOperation,
    media: MediaLibraryEntry | null,
    current: AdmittedWorkspaceSnapshot | null
  ) => Promise<T>,
  admitsSources = false,
  effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[],
  shouldCapture: () => boolean = () => true,
  options: {
    firstSourceMediaId?: string | undefined;
    previousOperationLifetime?: ReviewOperationLifetime;
    previousAlignWith?: VideoWorkspace | undefined;
  } = {}
): Promise<T & { readonly checkpointReceipt?: SyncCheckpointReceipt }> {
  const { firstSourceMediaId, previousOperationLifetime, previousAlignWith } = options;
  const execute = (prepared: ReviewReadySources, lifecyclePermit?: DurableAssetLifecyclePermit) =>
    runReviewWorkspaceWriteTransaction(lifecyclePermit, async (tx, physicalDelete) => {
      const current = await readSnapshot(
        tx,
        aggregateId,
        previousOperationLifetime,
        previousAlignWith
      );
      let media: MediaLibraryEntry | null = null;
      if (!current || !isSequenceWorkspace(current.snapshot.workspace)) {
        const sourceMediaId =
          current?.snapshot.workspace.sourceMediaId ?? firstSourceMediaId ?? aggregateId;
        media = parseMediaLibraryEntry(
          await tx.objectStore(MEDIA_LIBRARY_STORE).get(sourceMediaId)
        );
        if (!media || !media.mimeType.startsWith('video/'))
          throw new VideoWorkspaceError('missing-media');
        await promoteReviewPrimarySourceLifecycles(
          sourceMediaId,
          { media: tx.objectStore(MEDIA_LIBRARY_STORE), recordings: tx.objectStore(STORE_NAME) },
          Date.now()
        );
      }
      const result = await operation(tx, prepared, physicalDelete, media, current);
      const checkpointReceipt = shouldCapture()
        ? await captureCheckpointReceiptInTransaction(
            tx,
            { rootKind: 'video-review', rootId: aggregateId },
            () => captureVideoReviewInTransaction(tx, aggregateId)
          )
        : null;
      return preserveTransientStorageFormat(
        { ...result, ...(checkpointReceipt ? { checkpointReceipt } : {}) },
        readTransientStorageFormat(result)
      );
    });
  if (!admitsSources) return execute({ assets: new Map(), libraryAudioClaims: [] });
  const db = await initDB();
  return runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
    const prepared = await prepareReviewWorkspaceReadySources({
      aggregateId,
      effectSnapshots,
      missingHeadBehavior: firstSourceMediaId !== undefined ? 'allow-empty' : 'invalid',
      db,
    });
    return execute(prepared, lifecyclePermit);
  });
}

function emptyVideoWorkspace(
  aggregateId: string,
  source: ReviewSource,
  media: MediaLibraryEntry,
  sourceAssetId: string,
  now: number,
  revision: number,
  sequenceSource?: SequenceSource,
  initialSequence?: ReviewSequence
): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  const state = {
    ...advanced,
    ui: initialSequence
      ? { ...advanced.ui, mode: 'advanced', modeSelectionPending: false }
      : { ...advanced.ui, modeSelectionPending: true },
    background: { enabled: false, zoomBehavior: 'window' },
    presentation: createNewWorkspacePresentationSettings(),
  } as const;
  const seed = {
    aggregateId,
    generation: crypto.randomUUID(),
    ...(aggregateId !== media.id ? { sourceMediaId: media.id } : {}),
    source,
    sourceAssetId,
    revision,
    history: [],
    cursor: 0,
    advanced: state,
    createdAt: now,
    updatedAt: now,
  };
  if (sequenceSource) {
    if (
      sequenceSource.mediaId !== media.id ||
      sequenceSource.assetId !== sourceAssetId ||
      !sameReviewWorkspaceValue(parseReviewSource(sequenceSource), source)
    )
      throw new VideoWorkspaceError('changed-source');
    // These identities are scoped to one project and must match across opening and first save.
    const sequence =
      initialSequence ??
      createSequence(sequenceSource, {
        trackId: 'initial-track',
        clipId: 'initial-clip',
        occurrenceId: 'initial-occurrence',
      });
    const parsed = parseVideoWorkspace({
      ...seed,
      formatVersion: 5,
      project: {
        name: media.filename.trim().slice(0, 256) || 'Video project',
        lifecycle: { storageClass: 'library', savedAt: now, updatedAt: now },
      },
      baseline: {
        sequence,
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(state),
      },
    });
    if (!parsed) throw new VideoWorkspaceError('invalid');
    return parsed;
  }
  const legacy = parseVideoWorkspace({ ...seed, formatVersion: 1 });
  if (!legacy) throw new VideoWorkspaceError('invalid');
  return promoteCompleteVideoWorkspace(legacy, media.filename);
}

/** Reads a saved project or prepares an in-memory editor without changing Library retention. */
export async function readVideoWorkspaceOpening(input: {
  aggregateId: string;
  sourceMediaId?: string;
  requireExisting?: boolean;
  sequenceSource?: SequenceSource;
  source: ReviewSource;
  expectedSourceAssetId: string;
}): Promise<VideoWorkspaceOpening> {
  const source = parseReviewSource(input.source);
  if (!source) throw new VideoWorkspaceError('invalid');
  const db = await initDB();
  const tx = db.transaction(stores, 'readonly');
  const existing = await readSnapshot(tx, input.aggregateId);
  if (input.requireExisting && !existing) throw new VideoWorkspaceError('conflict');
  if (existing && isSequenceWorkspace(existing.snapshot.workspace)) {
    const match = existing.document.sequence?.sources.find(
      (item) => item.mediaId === input.sourceMediaId && item.assetId === input.expectedSourceAssetId
    );
    if (!match || !sameReviewWorkspaceValue(parseReviewSource(match), source))
      throw new VideoWorkspaceError('changed-source');
    if (existing.snapshot.workspace.project?.lifecycle.trashedAt !== undefined)
      throw new VideoWorkspaceError('missing-media');
    await tx.done;
    return { snapshot: existing.snapshot };
  }
  if (existing && input.sequenceSource) throw new VideoWorkspaceError('invalid');
  const mediaId = existing
    ? (existing.snapshot.workspace.sourceMediaId ?? input.aggregateId)
    : (input.sourceMediaId ?? input.aggregateId);
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  if (
    !media ||
    !media.mimeType.startsWith('video/') ||
    (!existing && media.lifecycle?.trashedAt !== undefined)
  )
    throw new VideoWorkspaceError('missing-media');
  const sourceAssetId =
    existing?.snapshot.workspace.sourceAssetId ?? (await readSourceAssetId(tx, mediaId));
  const generation = existing ? null : await readVideoReviewIdentity(tx, 'original', mediaId);
  await tx.done;
  if (
    sourceAssetId !== input.expectedSourceAssetId ||
    (existing && JSON.stringify(existing.snapshot.workspace.source) !== JSON.stringify(source)) ||
    (existing && input.sourceMediaId !== undefined && input.sourceMediaId !== mediaId)
  )
    throw new VideoWorkspaceError('changed-source');
  if (existing) {
    if (existing.snapshot.workspace.project?.lifecycle.trashedAt !== undefined)
      throw new VideoWorkspaceError('missing-media');
    return {
      snapshot: existing.snapshot.workspace.project
        ? existing.snapshot
        : withVideoWorkspaceStorageFormat(
            {
              ...existing.snapshot,
              workspace: materializeVideoWorkspaceProject(
                existing.snapshot.workspace,
                media.filename
              ),
            },
            existing.snapshot.storageFormatVersion
          ),
    };
  }
  return {
    snapshot: {
      workspace: emptyVideoWorkspace(
        input.aggregateId,
        source,
        media,
        sourceAssetId,
        Date.now(),
        1,
        input.sequenceSource
      ),
      draft: null,
    },
    original: {
      mediaId,
      createdAt: media.createdAt,
      generation,
      ...(input.sequenceSource ? { sequenceSource: structuredClone(input.sequenceSource) } : {}),
    },
  };
}

async function newVideoWorkspace(
  tx: WriteTransaction,
  aggregateId: string,
  source: ReviewSource,
  media: MediaLibraryEntry,
  now: number
): Promise<VideoWorkspace> {
  return emptyVideoWorkspace(
    aggregateId,
    source,
    media,
    await readSourceAssetId(tx, media.id),
    now,
    await allocateVideoReviewRevision(tx, aggregateId, 1)
  );
}

/** Opens the single session, retaining its complete history and recovery field on re-entry. */
export async function openVideoWorkspace(
  aggregateId: string,
  sourceValue: ReviewSource,
  expectedSourceAssetId?: string
): Promise<VideoWorkspaceSnapshot> {
  const source = parseReviewSource(sourceValue);
  if (!source) throw new VideoWorkspaceError('invalid');
  return mutate(aggregateId, async (tx, prepared, _physicalDelete, media, existing) => {
    if (!media) throw new VideoWorkspaceError('invalid');
    if (
      expectedSourceAssetId !== undefined &&
      expectedSourceAssetId !==
        (await readSourceAssetId(tx, existing?.snapshot.workspace.sourceMediaId ?? aggregateId))
    )
      throw new VideoWorkspaceError('changed-source');
    if (existing) {
      if (JSON.stringify(existing.snapshot.workspace.source) !== JSON.stringify(source))
        throw new VideoWorkspaceError('changed-source');
      await promoteReviewSourceLifecycles(
        existing.snapshot.workspace,
        {
          assets: tx.objectStore(PROJECT_ASSETS_STORE),
          media: tx.objectStore(MEDIA_LIBRARY_STORE),
          recordings: tx.objectStore(STORE_NAME),
        },
        prepared
      );
      if (existing.snapshot.workspace.project) return existing.snapshot;
      const retained = promoteCompleteVideoWorkspace(existing.snapshot.workspace, media.filename);
      const updated = {
        ...retained,
        revision: await allocateVideoReviewRevision(tx, aggregateId, retained.revision + 1),
        updatedAt: Math.max(Date.now(), retained.updatedAt),
      };
      const storageFormatVersion = await replaceWorkspaceStorage(
        tx,
        updated,
        reviewWorkspaceUsageKeys(updated)
      );
      return withVideoWorkspaceStorageFormat(
        { ...existing.snapshot, workspace: updated },
        storageFormatVersion
      );
    }
    if (media.lifecycle?.trashedAt !== undefined) throw new VideoWorkspaceError('missing-media');
    const workspace = await newVideoWorkspace(tx, aggregateId, source, media, Date.now());
    const storageFormatVersion = await replaceWorkspaceStorage(
      tx,
      workspace,
      reviewWorkspaceUsageKeys(workspace)
    );
    return withVideoWorkspaceStorageFormat({ workspace, draft: null }, storageFormatVersion);
  });
}

/** A multi-source import owns the same strict transaction as its new library originals. */
export async function createRecordingSetWorkspace(
  tx: WriteTransaction,
  aggregateId: string,
  sequence: ReviewSequence,
  now: number
): Promise<string> {
  const first = sequence.sources[0];
  const source = parseReviewSource(first);
  if (
    !first?.mediaId ||
    !source ||
    sequence.sources.length < 2 ||
    !aggregateId.startsWith('recording:quick-project:') ||
    aggregateId.length > 256
  )
    throw new VideoWorkspaceError('invalid');
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(first.mediaId)
  );
  if (
    !media ||
    (await tx.objectStore(MEDIA_LIBRARY_STORE).get(aggregateId)) ||
    (await readSnapshot(tx, aggregateId)) ||
    (await readVideoReviewIdentity(tx, 'retired-project', aggregateId)) ||
    (await readVideoReviewIdentity(tx, 'restored-project', aggregateId))
  )
    throw new VideoWorkspaceError('conflict');
  await assertUnusedVideoReviewIdentity(tx, aggregateId);
  const workspace = emptyVideoWorkspace(
    aggregateId,
    source,
    media,
    first.assetId,
    now,
    await allocateVideoReviewRevision(tx, aggregateId, 1),
    first,
    sequence
  );
  if (!workspace.generation) throw new VideoWorkspaceError('invalid');
  await assertSequenceSources(tx, workspace);
  await replaceWorkspaceStorage(tx, workspace, reviewWorkspaceUsageKeys(workspace));
  await initializeProjectCover(tx, aggregateId, media.id, undefined);
  await captureVideoReviewInTransaction(tx, aggregateId);
  return workspace.generation;
}

/** Check the saved lifetime, allowing edits to the project after the first commit. */
export async function assertRecordingSetWorkspace(tx: Transaction, id: string, generation: string) {
  const workspace = (await readSnapshot(tx, id))?.snapshot.workspace;
  if (
    !workspace?.project ||
    !isSequenceWorkspace(workspace) ||
    workspace.generation !== generation ||
    workspace.project.lifecycle.trashedAt !== undefined ||
    (await readVideoReviewIdentity(tx, 'retired-project', id)) ||
    (await readVideoReviewIdentity(tx, 'restored-project', id))
  )
    throw new VideoWorkspaceError('conflict');
}

/** Create a sibling with its own ID and retain the current project at its original ID. */
export async function createVideoWorkspaceProject(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  expectedGeneration: string | undefined;
  newProjectId: string;
  sequenceSourceId?: string;
  coverSourceId?: string;
  initialCover?: Blob;
}): Promise<VideoWorkspaceProjectCreationAcknowledgement> {
  if (
    !args.newProjectId ||
    args.newProjectId.length > 256 ||
    args.newProjectId === args.aggregateId
  )
    throw new VideoWorkspaceError('invalid');
  let fresh = false;
  let newProjectCheckpointReceipt: SyncCheckpointReceipt | null = null;
  const created = await mutate(
    args.aggregateId,
    async (tx, _prepared, _physicalDelete, original, opened) => {
      if (!opened) throw new VideoWorkspaceError('conflict');
      const previous = opened.snapshot.workspace;
      const available = opened.document.sequence?.sources.filter(isSequenceVideo);
      const selected = available?.find((item) =>
        args.sequenceSourceId === undefined
          ? available.length === 1
          : item.id === args.sequenceSourceId
      );
      const media = selected?.mediaId
        ? parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(selected.mediaId))
        : original;
      if (!media || (available && !selected)) throw new VideoWorkspaceError('invalid');
      const sourceKind = media.source.kind === 'project-export' ? 'export' : media.source.kind;
      const prefix = `${sourceKind}:quick-project:`;
      if (
        !args.newProjectId.startsWith(prefix) ||
        args.newProjectId.length === prefix.length ||
        args.newProjectId === media.id ||
        (await tx.objectStore(MEDIA_LIBRARY_STORE).get(args.newProjectId))
      )
        throw new VideoWorkspaceError('invalid');
      if (
        previous.sourceAssetId !== args.expectedSourceAssetId ||
        previous.generation !== args.expectedGeneration ||
        previous.project?.lifecycle.trashedAt !== undefined ||
        media.lifecycle?.trashedAt !== undefined
      )
        throw new VideoWorkspaceError('conflict');
      const existing = await readSnapshot(tx, args.newProjectId);
      if (existing) {
        if (
          existing.snapshot.workspace.sourceMediaId !== media.id ||
          existing.snapshot.workspace.sourceAssetId !==
            (selected?.assetId ?? previous.sourceAssetId) ||
          isSequenceWorkspace(existing.snapshot.workspace) !== !!selected ||
          existing.snapshot.workspace.project?.lifecycle.trashedAt !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        return existing.snapshot;
      }
      if (previous.revision !== args.expectedRevision) throw new VideoWorkspaceError('conflict');
      try {
        await assertUnusedVideoReviewIdentity(tx, args.newProjectId);
      } catch {
        throw new VideoWorkspaceError('conflict');
      }

      const now = Math.max(Date.now(), previous.createdAt + 1, previous.updatedAt);
      const workspace = selected
        ? emptyVideoWorkspace(
            args.newProjectId,
            parseReviewSource(selected)!,
            media,
            selected.assetId,
            now,
            await allocateVideoReviewRevision(tx, args.newProjectId, 1),
            selected
          )
        : await newVideoWorkspace(tx, args.newProjectId, previous.source, media, now);
      if (selected) await assertSequenceSources(tx, workspace);
      // Advance the original CAS so the same command cannot recreate a purged result.
      const retained = {
        ...previous,
        revision: await allocateVideoReviewRevision(
          tx,
          previous.aggregateId,
          previous.revision + 1
        ),
      };
      const storageFormatVersion = await replaceWorkspaceStorage(
        tx,
        workspace,
        reviewWorkspaceUsageKeys(workspace)
      );
      await writeWorkspaceStorage(tx, {
        storage: opened.storage,
        previous,
        workspace: retained,
        mode: 'cursor',
        usageReferenceKeys: reviewWorkspaceUsageKeys(retained),
      });
      await initializeProjectCover(
        tx,
        workspace.aggregateId,
        media.id,
        args.coverSourceId === media.id ? args.initialCover : undefined
      );
      newProjectCheckpointReceipt = await captureCheckpointReceiptInTransaction(
        tx,
        { rootKind: 'video-review', rootId: workspace.aggregateId },
        () => captureVideoReviewInTransaction(tx, workspace.aggregateId)
      );
      fresh = true;
      return withVideoWorkspaceStorageFormat<VideoWorkspaceSnapshot>(
        { workspace, draft: null },
        storageFormatVersion
      );
    },
    false,
    undefined,
    () => fresh
  );
  return withVideoWorkspaceStorageFormat(
    {
      workspace: created.workspace,
      draft: created.draft,
      ...(newProjectCheckpointReceipt ? { newProjectCheckpointReceipt } : {}),
      ...(created.checkpointReceipt
        ? { retainedEditorCheckpointReceipt: created.checkpointReceipt }
        : {}),
    },
    created.storageFormatVersion
  );
}

function requireSnapshot(
  admitted: AdmittedWorkspaceSnapshot | null,
  expectedRevision: number,
  expectedSourceAssetId: string
): AdmittedWorkspaceSnapshot {
  if (
    !admitted ||
    admitted.snapshot.workspace.revision !== expectedRevision ||
    admitted.snapshot.workspace.sourceAssetId !== expectedSourceAssetId
  )
    throw new VideoWorkspaceError('conflict');
  return admitted;
}

function encodeWorkspaceHistory(
  history: readonly ReviewOperation[],
  duration: number,
  unchanged?: ReadonlyMap<string, ReviewOperation>
): ReviewOperation[] {
  return history.map((operation) => {
    if (operation.target !== 'advancedContent') return operation;
    const existing = unchanged?.get(operation.id);
    if (existing && sameReviewWorkspaceValue(existing, operation)) return operation;
    const compact = createReviewAdvancedContentOperation(operation);
    // Preserve immutable admission unless the encoded operation actually changes.
    if (compact?.target !== 'sourceAudio') return operation;
    const parsed = parseReviewOperation(compact, duration);
    if (!parsed) throw new VideoWorkspaceError('invalid');
    return parsed;
  });
}

async function retainedProject(tx: WriteTransaction, previous: VideoWorkspace) {
  let project = previous.project;
  if (!project) {
    const media = parseMediaLibraryEntry(
      await tx.objectStore(MEDIA_LIBRARY_STORE).get(previous.sourceMediaId ?? previous.aggregateId)
    );
    if (!media) throw new VideoWorkspaceError('missing-media');
    project = materializeVideoWorkspaceProject(previous, media.filename).project;
  }
  return project;
}

async function writeWarmFormat5Snapshot(
  tx: WriteTransaction,
  previous: VideoWorkspace,
  captured: VideoWorkspace,
  storage: WorkspaceStorageRead,
  physicalDelete: PhysicalDeleteAssetOperation,
  prepared: ReviewReadySources,
  currentDocument?: ReviewDocument
): Promise<WrittenWorkspace> {
  const nextRevision = previous.revision + 1;
  const updatedAt = Math.max(Date.now(), previous.updatedAt, captured.updatedAt);
  const fallback = () =>
    putWorkspace(
      tx,
      previous,
      { ...captured, revision: previous.revision, createdAt: previous.createdAt },
      storage,
      'replace',
      physicalDelete,
      prepared,
      currentDocument
    );
  if (
    !Number.isSafeInteger(nextRevision) ||
    nextRevision < 1 ||
    !Number.isFinite(updatedAt) ||
    updatedAt < previous.createdAt
  ) {
    return fallback();
  }
  const project = await retainedProject(tx, previous);
  const finalizeCanonical = prepareCanonicalWarmVideoWorkspaceSave({
    previous,
    captured,
    updatedAt,
    project,
  });
  if (!finalizeCanonical) return fallback();
  const allocatedRevision = await allocateVideoReviewRevision(
    tx,
    captured.aggregateId,
    nextRevision
  );
  const canonical = finalizeCanonical(allocatedRevision);
  if (!canonical) throw new VideoWorkspaceError('invalid');
  return writeRetainedWorkspace(
    tx,
    previous,
    canonical,
    storage,
    'replace',
    physicalDelete,
    prepared,
    currentDocument
  );
}

async function putWorkspace(
  tx: WriteTransaction,
  previous: VideoWorkspace,
  workspace: VideoWorkspace,
  storage: WorkspaceStorageRead,
  mode: 'append' | 'cursor' | 'replace',
  physicalDelete: PhysicalDeleteAssetOperation,
  prepared: ReviewReadySources = { assets: new Map(), libraryAudioClaims: [] },
  currentDocument?: ReviewDocument
): Promise<WrittenWorkspace> {
  const proposed = {
    ...(mode === 'cursor'
      ? withoutVideoWorkspaceTyping(workspace)
      : pruneReviewAnnotationEffectSnapshots(
          mode === 'append' ? withoutVideoWorkspaceTyping(workspace) : workspace
        )),
    revision: workspace.revision + 1,
    updatedAt: Math.max(Date.now(), workspace.updatedAt),
  };
  if (isRampWorkspace(previous) && !isRampWorkspace(proposed))
    throw new VideoWorkspaceError('invalid');
  if (isRampWorkspace(proposed)) {
    const validated = inspectVideoWorkspace(proposed, readSpeedRamps).workspace;
    if (!validated || isSequenceWorkspace(validated) !== isSequenceWorkspace(previous))
      throw new VideoWorkspaceError('invalid');
    return writePreparedWorkspace(
      tx,
      previous,
      validated,
      storage,
      'replace',
      physicalDelete,
      prepared,
      currentDocument
    );
  }
  const admitted = parseVideoWorkspace(proposed);
  if (!admitted) throw new VideoWorkspaceError('invalid');
  // Re-encode only after full before-state and redo admission; each accepted step keeps its identity.
  const unchanged =
    previous.formatVersion === 3 || previous.formatVersion === 4 || previous.formatVersion === 5
      ? new Map(previous.history.map((operation) => [operation.id, operation]))
      : undefined;
  const encodedHistory = encodeWorkspaceHistory(
    admitted.history,
    admitted.source.duration,
    unchanged
  );
  const encoded = {
    ...admitted,
    history: encodedHistory,
  };
  return writePreparedWorkspace(
    tx,
    previous,
    encoded,
    storage,
    mode,
    physicalDelete,
    prepared,
    currentDocument
  );
}

async function writePreparedWorkspace(
  tx: WriteTransaction,
  previous: VideoWorkspace,
  encoded: VideoWorkspace,
  storage: WorkspaceStorageRead,
  mode: 'append' | 'cursor' | 'replace',
  physicalDelete: PhysicalDeleteAssetOperation,
  prepared: ReviewReadySources,
  currentDocument?: ReviewDocument
): Promise<WrittenWorkspace> {
  const project = await retainedProject(tx, previous);
  const retained: VideoWorkspace = {
    ...encoded,
    revision: await allocateVideoReviewRevision(tx, encoded.aggregateId, encoded.revision),
    formatVersion: encoded.formatVersion >= 5 ? encoded.formatVersion : 4,
    baseline: completeDocumentBaseline(encoded),
    project,
  };
  return writeRetainedWorkspace(
    tx,
    previous,
    retained,
    storage,
    mode,
    physicalDelete,
    prepared,
    currentDocument
  );
}

async function admitWorkspaceSources(
  tx: WriteTransaction,
  previous: VideoWorkspace | RampWorkspace,
  next: VideoWorkspace | RampWorkspace,
  persisted: boolean,
  prepared: ReviewReadySources
) {
  if (next.formatVersion === 5 || next.formatVersion === 7) {
    if (previous.formatVersion !== 5 && previous.formatVersion !== 7)
      throw new VideoWorkspaceError('invalid');
    const before = persisted ? previous : undefined;
    await assertSequenceSources(tx, next, before);
    const retained = new Set(
      before ? retainedSequenceSources(before).map((item) => item.mediaId) : []
    );
    for (const source of retainedSequenceSources(next)) {
      if (!source.mediaId || retained.has(source.mediaId)) continue;
      await promoteReviewPrimarySourceLifecycles(
        source.mediaId,
        { media: tx.objectStore(MEDIA_LIBRARY_STORE), recordings: tx.objectStore(STORE_NAME) },
        Date.now()
      );
      retained.add(source.mediaId);
    }
  }
  await admitAndPromoteReviewSources(
    next,
    previous,
    {
      assets: tx.objectStore(PROJECT_ASSETS_STORE),
      media: tx.objectStore(MEDIA_LIBRARY_STORE),
      recordings: tx.objectStore(STORE_NAME),
    },
    prepared
  );
}

async function retireReleasedSources(
  tx: WriteTransaction,
  previous: VideoWorkspace | RampWorkspace,
  next: VideoWorkspace | RampWorkspace,
  physicalDelete: PhysicalDeleteAssetOperation
) {
  const retained = collectReviewAssetReferences(next);
  await enqueuePrivateSourceRetirement(
    tx,
    [...collectReviewAssetReferences(previous)]
      .filter((reference) => !retained.has(reference))
      .map((reference) => reference.slice('project-asset:'.length)),
    physicalDelete
  );
}

async function writeRetainedWorkspace(
  tx: WriteTransaction,
  previous: VideoWorkspace,
  retained: VideoWorkspace,
  storage: WorkspaceStorageRead,
  mode: 'append' | 'cursor' | 'replace',
  physicalDelete: PhysicalDeleteAssetOperation,
  prepared: ReviewReadySources,
  currentDocument?: ReviewDocument
): Promise<WrittenWorkspace> {
  const compacted = compactVideoWorkspaceHistory(retained);
  const next = compacted.workspace;
  await admitWorkspaceSources(tx, previous, next, storage.head !== undefined, prepared);
  if (isRampWorkspace(next)) {
    const workspace = await replaceRampWorkspaceStorage(tx, next);
    await retireReleasedSources(tx, previous, workspace, physicalDelete);
    return { workspace, storageFormatVersion: workspace.formatVersion === 7 ? 10 : 9 };
  }
  const storageFormatVersion = await writeWorkspaceStorage(tx, {
    previous,
    workspace: next,
    storage,
    mode,
    retentionStart:
      mode === 'replace' ? retainedWorkspaceReplacementStart(previous, next) : compacted.start,
    usageReferenceKeys: reviewWorkspaceUsageKeys(next, currentDocument),
    currentDocument,
  });
  if (mode !== 'cursor') await retireReleasedSources(tx, previous, next, physicalDelete);
  return { workspace: next, storageFormatVersion };
}

function prepareOwnedAppend(
  admitted: AdmittedWorkspaceSnapshot,
  operation: ReviewOperation,
  merged: readonly ReviewAnnotationEffectSnapshot[] | undefined,
  document: ReviewDocument
): VideoWorkspace {
  const candidate = prepareCanonicalVideoWorkspaceAppend(
    admitted.snapshot.workspace,
    operation,
    merged,
    document
  );
  if (!candidate) throw new VideoWorkspaceError('invalid');
  return candidate;
}

type CommitVideoWorkspaceArgs = {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  /** Captured local workspace lifetime for session commits, including legacy absence. */
  expectedGeneration?: string | undefined;
  operation: unknown;
  consumeDraftRevision?: number;
  /** Snapshot registry and authored operation are admitted by the same durable transaction. */
  effectSnapshots?: unknown;
};

function prepareCommittedOperation(
  admitted: AdmittedWorkspaceSnapshot,
  args: CommitVideoWorkspaceArgs,
  effectSnapshots: readonly ReviewAnnotationEffectSnapshot[] | undefined
) {
  const {
    snapshot: { workspace, draft },
    document,
  } = admitted;
  if ('expectedGeneration' in args && args.expectedGeneration !== workspace.generation)
    throw new VideoWorkspaceError('conflict');
  const parsed = parseReviewOperation(
    args.operation,
    workspaceOperationDuration(workspace.formatVersion, workspace.source.duration, args.operation),
    'retained',
    isRampWorkspace(workspace) ? readSpeedRamps : undefined
  );
  if (!parsed) throw new VideoWorkspaceError('invalid');
  const operation =
    parsed.target === 'edit' ||
    parsed.target === 'editBatch' ||
    parsed.target === 'timelineDeleteBatch' ||
    parsed.target === 'timelineInsertBatch'
      ? {
          ...parsed,
          ...CANONICAL_REVIEW_EDIT_FLAGS,
        }
      : parsed;
  if (
    args.consumeDraftRevision !== undefined &&
    (!draft ||
      draft.revision !== args.consumeDraftRevision ||
      operation.target !== 'annotation' ||
      JSON.stringify(operation.after) !== JSON.stringify(draft.annotation) ||
      JSON.stringify(operation.before) !== JSON.stringify(draft.before))
  )
    throw new VideoWorkspaceError('conflict');
  const selected = applyReviewOperation(document, operation, workspace.source);
  const merged = effectSnapshots
    ? mergeReviewAnnotationEffectSnapshots(workspace.effectSnapshots ?? [], effectSnapshots)
    : undefined;
  if (merged === null) throw new VideoWorkspaceError('invalid');
  return { operation, selected, merged };
}

/** Commits one operation; a matching recovery draft is consumed atomically with the history. */
export async function commitVideoWorkspace(
  args: CommitVideoWorkspaceArgs
): Promise<VideoWorkspaceSnapshot> {
  const committed = await commitVideoWorkspaceWithProjection(args);
  return withVideoWorkspaceStorageFormat(
    {
      ...committed.snapshot,
      ...(committed.checkpointReceipt ? { checkpointReceipt: committed.checkpointReceipt } : {}),
    },
    committed.snapshot.storageFormatVersion
  );
}

/** Returns the document admitted and changed by this committed mutation, never a cached read. */
export async function commitVideoWorkspaceWithProjection(args: CommitVideoWorkspaceArgs): Promise<{
  readonly checkpointReceipt?: SyncCheckpointReceipt;
  snapshot: VideoWorkspaceSnapshot;
  document: ReviewDocument;
}> {
  const effectSnapshots =
    args.effectSnapshots === undefined
      ? undefined
      : parseReviewAnnotationEffectSnapshots(args.effectSnapshots);
  if (
    effectSnapshots === null ||
    (effectSnapshots &&
      (!isRecord(args.operation) || args.operation['target'] !== 'advancedContent'))
  )
    throw new VideoWorkspaceError('invalid');
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, _media, current) => {
      const admitted = await requireSnapshot(
        current,
        args.expectedRevision,
        args.expectedSourceAssetId
      );
      const {
        snapshot: { workspace, draft },
        storage,
      } = admitted;
      const { operation, selected, merged } = prepareCommittedOperation(
        admitted,
        args,
        effectSnapshots
      );
      const next =
        isRecord(storage.head) &&
        (storage.head['formatVersion'] === 3 ||
          storage.head['formatVersion'] === 5 ||
          storage.head['formatVersion'] === 6 ||
          storage.head['formatVersion'] === 7 ||
          storage.head['formatVersion'] === 8)
          ? await writePreparedWorkspace(
              tx,
              workspace,
              prepareOwnedAppend(admitted, operation, merged, selected),
              storage,
              'append',
              physicalDelete,
              prepared,
              selected
            )
          : await putWorkspace(
              tx,
              workspace,
              {
                ...workspace,
                ...(merged ? { effectSnapshots: merged } : {}),
                history: [...workspace.history.slice(0, workspace.cursor), operation],
                cursor: workspace.cursor + 1,
              },
              storage,
              'append',
              physicalDelete,
              prepared,
              selected
            );
      if (args.consumeDraftRevision !== undefined)
        await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(args.aggregateId);
      return {
        snapshot: withVideoWorkspaceStorageFormat(
          {
            workspace: next.workspace,
            draft: args.consumeDraftRevision === undefined ? draft : null,
          },
          next.storageFormatVersion
        ),
        document: selected,
      };
    },
    isRecord(args.operation) &&
      (args.operation['target'] === 'sequence' ||
        args.operation['target'] === 'advancedContent' ||
        args.operation['target'] === 'timelineDeleteBatch' ||
        args.operation['target'] === 'timelineInsertBatch'),
    effectSnapshots
  );
}

/** Explicit field publication retains its earliest before state under the existing fresh CAS. */
export async function saveVideoWorkspaceTyping(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  change: unknown;
}): Promise<VideoWorkspaceSnapshot> {
  // Capture before the first await. Only the stored format can authorize a retained ramp.
  const legacy = parseVideoWorkspaceTypingChange(args.change);
  const change = legacy ?? parseVideoWorkspaceTypingChange(args.change, readSpeedRamps);
  if (!change) throw new VideoWorkspaceError('invalid');
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, _media, current) => {
      const { snapshot, document, storage } = await requireSnapshot(
        current,
        args.expectedRevision,
        args.expectedSourceAssetId
      );
      if (!legacy && !isRampWorkspace(snapshot.workspace)) throw new VideoWorkspaceError('invalid');
      let candidate: VideoWorkspace;
      try {
        candidate = prepareVideoWorkspaceTyping(snapshot.workspace, document, change);
      } catch {
        throw new VideoWorkspaceError('conflict');
      }
      const written = await putWorkspace(
        tx,
        snapshot.workspace,
        candidate,
        storage,
        'replace',
        physicalDelete,
        prepared
      );
      return withVideoWorkspaceStorageFormat(
        { ...snapshot, workspace: written.workspace },
        written.storageFormatVersion
      );
    },
    true
  );
}

/** Moves the existing cursor atomically; a boundary click does not create a revision. */
export async function moveVideoWorkspaceHistory(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  direction: ReviewHistoryMove;
}): Promise<VideoWorkspaceSnapshot> {
  return mutate(args.aggregateId, async (tx, _prepared, physicalDelete, _media, current) => {
    const { snapshot, storage } = await requireSnapshot(
      current,
      args.expectedRevision,
      args.expectedSourceAssetId
    );
    const cursor = resolveReviewWorkspaceHistoryCursor(snapshot.workspace, args.direction);
    if (
      cursor === snapshot.workspace.cursor ||
      cursor < 0 ||
      cursor > snapshot.workspace.history.length
    )
      return snapshot;
    const written = await putWorkspace(
      tx,
      snapshot.workspace,
      moveReviewWorkspaceCursor(snapshot.workspace, cursor),
      storage,
      'cursor',
      physicalDelete
    );
    return withVideoWorkspaceStorageFormat(
      { ...snapshot, workspace: written.workspace },
      written.storageFormatVersion
    );
  });
}

/** Replaces the whole advanced state; deletion happens only through explicit replacement. */
export async function saveVideoWorkspaceAdvanced(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  advanced: unknown;
}): Promise<VideoWorkspaceSnapshot> {
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, _media, current) => {
      const { snapshot, storage } = await requireSnapshot(
        current,
        args.expectedRevision,
        args.expectedSourceAssetId
      );
      const advanced = loadQuickEditAdvancedState(
        args.advanced,
        undefined,
        isRampWorkspace(snapshot.workspace) ? readSpeedRamps : undefined
      );
      if (!advanced) throw new VideoWorkspaceError('invalid');
      const candidate: VideoWorkspace = {
        ...snapshot.workspace,
        advanced,
        ...(snapshot.workspace.baseline
          ? {
              baseline: {
                ...snapshot.workspace.baseline,
                advancedContent: reviewAdvancedContentBaseline(advanced),
              },
            }
          : {}),
      };
      const written = await putWorkspace(
        tx,
        snapshot.workspace,
        candidate,
        storage,
        'replace',
        physicalDelete,
        prepared
      );
      return withVideoWorkspaceStorageFormat(
        { ...snapshot, workspace: written.workspace },
        written.storageFormatVersion
      );
    },
    true
  );
}

/** Saves or explicitly discards field recovery, independently of the document history. */
export async function saveVideoWorkspaceDraft(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  expectedDraftRevision: number | null;
  annotation: unknown;
  before: unknown;
}): Promise<VideoWorkspaceSnapshot> {
  return mutate(args.aggregateId, async (tx, _prepared, physicalDelete, _media, current) => {
    const { snapshot, storage } = await requireSnapshot(
      current,
      args.expectedRevision,
      args.expectedSourceAssetId
    );
    if ((snapshot.draft?.revision ?? null) !== args.expectedDraftRevision)
      throw new VideoWorkspaceError('conflict');
    if (args.annotation === null) {
      await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(args.aggregateId);
      // Advancing the workspace revision prevents an old writer matching a recreated draft.
      if (snapshot.draft || !snapshot.workspace.project) {
        const written = await putWorkspace(
          tx,
          snapshot.workspace,
          snapshot.workspace,
          storage,
          'cursor',
          physicalDelete
        );
        return withVideoWorkspaceStorageFormat(
          { workspace: written.workspace, draft: null },
          written.storageFormatVersion
        );
      }
      return withVideoWorkspaceStorageFormat(
        { workspace: snapshot.workspace, draft: null },
        snapshot.storageFormatVersion
      );
    }
    const draft = parseVideoWorkspaceDraft(
      {
        aggregateId: args.aggregateId,
        revision: (snapshot.draft?.revision ?? 0) + 1,
        annotation: args.annotation,
        before: args.before,
        updatedAt: Date.now(),
      },
      current?.document.sequence
        ? sequenceDuration(current.document.sequence, current.document.advancedContent.audio)
        : snapshot.workspace.source.duration
    );
    if (!draft) throw new VideoWorkspaceError('invalid');
    await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).put(draft);
    if (snapshot.workspace.project) {
      return withVideoWorkspaceStorageFormat(
        { workspace: snapshot.workspace, draft },
        snapshot.storageFormatVersion
      );
    }
    const written = await putWorkspace(
      tx,
      snapshot.workspace,
      snapshot.workspace,
      storage,
      'cursor',
      physicalDelete
    );
    return withVideoWorkspaceStorageFormat(
      { workspace: written.workspace, draft },
      written.storageFormatVersion
    );
  });
}

async function initializeProjectCover(
  tx: WriteTransaction,
  id: string,
  mediaId: string,
  cover?: Blob
) {
  const store = tx.objectStore(THUMBNAILS_STORE);
  if (cover) {
    await store.put(projectCoverEntry(id, cover, Date.now()));
    return;
  }
  const source = parseMediaThumbnailEntry(await store.get(mediaId));
  if (
    source &&
    source.assetId === mediaId &&
    source.blob.size <= 1024 * 1024 &&
    /^image\/(webp|jpeg|png)$/.test(source.blob.type)
  )
    await store.put({ ...source, assetId: id });
}

async function completeFirstReviewSave(
  tx: WriteTransaction,
  id: string,
  original: VideoReviewOriginalIdentity,
  media: MediaLibraryEntry | null,
  initialCover?: Blob
) {
  await initializeProjectCover(tx, id, original.mediaId, initialCover);
  if (media?.lifecycle?.storageClass === 'temporary') {
    const catalog = tx.objectStore(MEDIA_LIBRARY_STORE);
    const promoted = parseMediaLibraryEntry(await catalog.get(media.id));
    if (!promoted) throw new VideoWorkspaceError('missing-media');
    await catalog.put({ ...promoted, savedIndependently: false });
  }
}

type SaveVideoWorkspaceSnapshotArgs = {
  initialCover?: Blob;
  explicitCover?: boolean;
  aggregateId: string;
  expectedRevision: number;
  expectedDraftRevision: number | null;
  expectedSourceAssetId: string;
  workspace: unknown;
  draft: unknown;
  original?: VideoWorkspaceOpening['original'];
};

/** Atomically saves a paused editor buffer, rejecting both document and draft-only competitors. */
export async function saveVideoWorkspaceSnapshot(
  args: SaveVideoWorkspaceSnapshotArgs
): Promise<VideoWorkspaceSnapshot> {
  const saved = await saveVideoWorkspaceSnapshotWithProjection(args);
  return withVideoWorkspaceStorageFormat(
    {
      ...saved.snapshot,
      ...(saved.checkpointReceipt ? { checkpointReceipt: saved.checkpointReceipt } : {}),
    },
    saved.snapshot.storageFormatVersion
  );
}

/** Returns the document admitted by this committed buffered save, never a cached read. */
export async function saveVideoWorkspaceSnapshotWithProjection(
  args: SaveVideoWorkspaceSnapshotArgs
): Promise<{
  readonly checkpointReceipt?: SyncCheckpointReceipt;
  snapshot: VideoWorkspaceSnapshot;
  document: ReviewDocument;
}> {
  const full =
    isRecord(args.workspace) &&
    (args.workspace['formatVersion'] === 6 || args.workspace['formatVersion'] === 7)
      ? inspectVideoWorkspace(args.workspace, readSpeedRamps)
      : undefined;
  const captured = full ? full.workspace : parseAdmittedVideoWorkspace(args.workspace);
  if (!captured) throw new VideoWorkspaceError('invalid');
  const capturedDocument = full?.document ?? takeAdmittedVideoWorkspaceDocument(captured);
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, media, admitted) => {
      const original = args.original;
      if (original) {
        if (
          admitted ||
          args.aggregateId === original.mediaId ||
          media?.id !== original.mediaId ||
          args.expectedRevision !== 1 ||
          (await readVideoReviewIdentity(tx, 'retired-project', args.aggregateId)) !== null ||
          (await tx.objectStore(MEDIA_LIBRARY_STORE).get(args.aggregateId)) !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        await assertVideoReviewOriginalCurrent(tx, original, args.expectedSourceAssetId);
        if (
          captured.sourceMediaId !== original.mediaId ||
          !captured.generation ||
          (!captured.history.length &&
            args.draft === null &&
            !(args.explicitCover && args.initialCover))
        )
          throw new VideoWorkspaceError('invalid');
        await assertUnusedVideoReviewIdentity(tx, args.aggregateId);
      }
      const {
        snapshot: current,
        storage,
      }: Pick<AdmittedWorkspaceSnapshot, 'snapshot' | 'storage'> =
        original && media
          ? {
              snapshot: {
                workspace: {
                  ...emptyVideoWorkspace(
                    args.aggregateId,
                    captured.source,
                    { ...media, filename: captured.project?.name ?? media.filename },
                    args.expectedSourceAssetId,
                    captured.createdAt,
                    args.expectedRevision,
                    original.sequenceSource
                  ),
                  generation: captured.generation!,
                },
                draft: null,
              },
              storage: await readWorkspaceStorage(tx, args.aggregateId),
            }
          : requireSnapshot(admitted, args.expectedRevision, args.expectedSourceAssetId);
      if ((current.draft?.revision ?? null) !== args.expectedDraftRevision)
        throw new VideoWorkspaceError('conflict');
      const workspace = captured;
      if (
        !workspace ||
        workspace.aggregateId !== args.aggregateId ||
        workspace.generation !== current.workspace.generation ||
        isSequenceWorkspace(workspace) !== isSequenceWorkspace(current.workspace) ||
        (isRampWorkspace(current.workspace) && !isRampWorkspace(workspace)) ||
        (isRampWorkspace(workspace) &&
          current.workspace.project?.lifecycle.trashedAt !== undefined) ||
        workspace.sourceAssetId !== current.workspace.sourceAssetId ||
        workspace.sourceMediaId !== current.workspace.sourceMediaId ||
        JSON.stringify(workspace.source) !== JSON.stringify(current.workspace.source)
      )
        throw new VideoWorkspaceError('invalid');
      const parsedDraft =
        args.draft === null
          ? null
          : parseVideoWorkspaceDraft(
              args.draft,
              capturedDocument?.sequence
                ? sameReviewWorkspaceValue(args.draft, current.draft)
                  ? Number.MAX_SAFE_INTEGER
                  : sequenceDuration(
                      capturedDocument.sequence,
                      capturedDocument.advancedContent.audio
                    )
                : workspace.source.duration
            );
      if (args.draft !== null && (!parsedDraft || parsedDraft.aggregateId !== args.aggregateId))
        throw new VideoWorkspaceError('invalid');
      const isWarmFormat5 =
        !original &&
        isRecord(storage.head) &&
        (storage.head['formatVersion'] === 5 ||
          storage.head['formatVersion'] === 6 ||
          storage.head['formatVersion'] === 7 ||
          storage.head['formatVersion'] === 8) &&
        (current.workspace.formatVersion === 4 || current.workspace.formatVersion === 5) &&
        current.workspace.baseline !== undefined &&
        workspace.formatVersion === current.workspace.formatVersion &&
        workspace.baseline !== undefined;
      const next = isWarmFormat5
        ? await writeWarmFormat5Snapshot(
            tx,
            current.workspace,
            workspace,
            storage,
            physicalDelete,
            prepared,
            capturedDocument ?? undefined
          )
        : await putWorkspace(
            tx,
            current.workspace,
            {
              ...workspace,
              revision: current.workspace.revision,
              createdAt: current.workspace.createdAt,
            },
            storage,
            'replace',
            physicalDelete,
            prepared,
            capturedDocument ?? undefined
          );
      const draft = parsedDraft
        ? { ...parsedDraft, revision: (current.draft?.revision ?? 0) + 1, updatedAt: Date.now() }
        : null;
      if (draft) await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).put(draft);
      else await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(args.aggregateId);
      if (original)
        await completeFirstReviewSave(tx, args.aggregateId, original, media, args.initialCover);
      return {
        snapshot: withVideoWorkspaceStorageFormat(
          { workspace: next.workspace, draft },
          next.storageFormatVersion
        ),
        document:
          capturedDocument && next.workspace.formatVersion === workspace.formatVersion
            ? capturedDocument
            : replayReviewHistory(
                next.workspace.history,
                next.workspace.cursor,
                next.workspace.source,
                reviewDocumentBaseline(next.workspace)
              ),
      };
    },
    true,
    captured.effectSnapshots,
    undefined,
    {
      firstSourceMediaId: args.original?.mediaId,
      // The acknowledged history comes from the separately admitted capture.
      previousOperationLifetime: 'transient',
      previousAlignWith: captured,
    }
  );
}

/** Full snapshots have no incremental publication authority. A missing row is never an empty edit. */
async function readFullWorkspace(tx: Transaction, id: string, initial?: VideoWorkspaceOpening) {
  const { head, rows, logical } = await readWorkspaceStorage(tx, id);
  const draft: unknown = await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(id);
  if (initial) {
    if (
      !initial.original ||
      head !== undefined ||
      rows.length ||
      draft !== undefined ||
      id === initial.original.mediaId ||
      (await tx.objectStore(MEDIA_LIBRARY_STORE).get(id)) !== undefined
    )
      throw new VideoWorkspaceError('conflict');
    await assertVideoReviewOriginalCurrent(
      tx,
      initial.original,
      initial.snapshot.workspace.sourceAssetId
    );
    return initial.snapshot;
  }
  if (head === undefined) throw new VideoWorkspaceError('conflict');
  let workspace: VideoWorkspace | RampWorkspace | null;
  if (isRecord(head) && isRampStorageVersion(head['formatVersion'])) {
    const { inspected } = materializeAndInspectWorkspaceStorage(head, rows, readSpeedRamps);
    workspace = inspected?.workspace ?? null;
  } else {
    const legacy = parseVideoWorkspace(logical);
    workspace = legacy;
    if (legacy && legacy.formatVersion < 4) {
      const media = parseMediaLibraryEntry(
        await tx.objectStore(MEDIA_LIBRARY_STORE).get(legacy.sourceMediaId ?? id)
      );
      if (!media) throw new VideoWorkspaceError('missing-media');
      workspace = promoteCompleteVideoWorkspace(legacy, media.filename);
    }
  }
  if (!workspace || workspace.aggregateId !== id) throw new VideoWorkspaceError('invalid');
  if (workspace.project?.lifecycle.trashedAt !== undefined)
    throw new VideoWorkspaceError('conflict');
  return { workspace, draft: readRetainedDraft(draft, workspace) };
}

async function observeFullWorkspace(tx: Transaction, id: string, initial?: VideoWorkspaceOpening) {
  const snapshot = await readFullWorkspace(tx, id, initial);
  const { workspace } = snapshot;
  const retired = await readVideoReviewIdentity(tx, 'retired-project', id);
  const restored = await readVideoReviewIdentity(tx, 'restored-project', id);
  const retiredRevision = await readVideoReviewRetiredRevision(tx, id);
  if (initial && (retired || restored)) throw new VideoWorkspaceError('conflict');
  const mediaIds = new Set<string>();
  if (workspace.formatVersion === 5 || workspace.formatVersion === 7) {
    await assertSequenceSources(tx, workspace, initial ? undefined : workspace);
    for (const source of retainedSequenceSources(workspace)) {
      if (source.mediaId) mediaIds.add(source.mediaId);
    }
  } else {
    const primary = workspace.sourceMediaId ?? id;
    if ((await readSourceAssetId(tx, primary)) !== workspace.sourceAssetId)
      throw new VideoWorkspaceError('changed-source');
    mediaIds.add(primary);
  }
  const originals: VideoReviewOriginalIdentity[] = [];
  for (const mediaId of mediaIds) {
    const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
    if (!media || media.id !== mediaId) throw new VideoWorkspaceError('missing-media');
    originals.push({
      mediaId,
      createdAt: media.createdAt,
      generation: await readVideoReviewIdentity(tx, 'original', mediaId),
    });
  }
  return { snapshot, retired, restored, retiredRevision, originals };
}

type FullObservation = Awaited<ReturnType<typeof observeFullWorkspace>>;
const fullOpenings = new WeakMap<
  RampWorkspaceOpening,
  { observed: FullObservation; initial: VideoWorkspaceOpening | undefined }
>();

/** This internal handle binds a detached edit to the observed project and source lifetimes. */
export async function readRampWorkspaceOpening(
  reader: RampFormat,
  target: string | Parameters<typeof readVideoWorkspaceOpening>[0]
): Promise<RampWorkspaceOpening> {
  if (reader !== readSpeedRamps) throw new VideoWorkspaceError('invalid');
  const id = typeof target === 'string' ? target : target.aggregateId;
  const initial =
    typeof target === 'string'
      ? undefined
      : await readVideoWorkspaceOpening(structuredClone(target));
  const db = await initDB();
  const tx = db.transaction(stores, 'readonly');
  try {
    const observed = await observeFullWorkspace(tx, id, initial);
    await tx.done;
    const opening = structuredClone(observed.snapshot);
    fullOpenings.set(opening, { observed, initial });
    return opening;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
}

function captureRampSnapshot(
  base: RampWorkspaceOpening,
  candidate: RampWorkspaceSnapshot,
  first: boolean
): RampWorkspaceSnapshot {
  const inspected = inspectVideoWorkspace(candidate.workspace, readSpeedRamps);
  const { workspace, document } = inspected;
  const previous = base.workspace;
  if (
    !workspace ||
    !previous.project ||
    workspace.aggregateId !== previous.aggregateId ||
    workspace.revision !== previous.revision ||
    workspace.generation !== previous.generation ||
    (workspace.formatVersion === 7) !==
      (previous.formatVersion === 5 || previous.formatVersion === 7) ||
    workspace.sourceAssetId !== previous.sourceAssetId ||
    workspace.sourceMediaId !== previous.sourceMediaId ||
    !sameReviewWorkspaceValue(workspace.source, previous.source) ||
    (first && !workspace.history.length && candidate.draft === null)
  )
    throw new VideoWorkspaceError('invalid');
  const draft =
    candidate.draft === null
      ? null
      : parseVideoWorkspaceDraft(
          candidate.draft,
          document.sequence
            ? sameReviewWorkspaceValue(candidate.draft, base.draft)
              ? Number.MAX_SAFE_INTEGER
              : sequenceDuration(document.sequence, document.advancedContent.audio)
            : workspace.source.duration
        );
  if (candidate.draft !== null && (!draft || draft.aggregateId !== workspace.aggregateId))
    throw new VideoWorkspaceError('invalid');
  return {
    workspace: { ...workspace, project: previous.project, createdAt: previous.createdAt },
    draft,
  };
}

/** Internal full replacement only. No delta, sync publication or warm writer receipt. */
export async function saveRampWorkspaceSnapshot(
  opening: RampWorkspaceOpening,
  candidate: RampWorkspaceSnapshot
): Promise<RampWorkspaceSnapshot> {
  const basis = fullOpenings.get(opening);
  if (!basis) throw new VideoWorkspaceError('conflict');
  const { observed, initial } = basis;
  const previous = observed.snapshot.workspace;
  const id = previous.aggregateId;
  const captured = captureRampSnapshot(observed.snapshot, structuredClone(candidate), !!initial);
  return runWithDurableAssetLifecycleLock(async (permit) => {
    const prepared = await prepareFullReviewSources(previous, captured.workspace.effectSnapshots);
    return runReviewWorkspaceWriteTransaction(permit, async (tx, physicalDelete) => {
      if (await readEnabledCaptureProfile(tx)) throw new VideoWorkspaceError('conflict');
      const current = await observeFullWorkspace(tx, id, initial);
      if (!sameReviewWorkspaceValue(current, observed)) throw new VideoWorkspaceError('conflict');
      const now = Math.max(Date.now(), previous.updatedAt);
      const primary = previous.sourceMediaId ?? id;
      const media = initial
        ? parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(primary))
        : null;
      if (captured.workspace.formatVersion === 6) {
        await promoteReviewPrimarySourceLifecycles(
          primary,
          { media: tx.objectStore(MEDIA_LIBRARY_STORE), recordings: tx.objectStore(STORE_NAME) },
          now
        );
      }
      const workspace = await replaceRampWorkspaceStorage(tx, {
        ...captured.workspace,
        revision: await allocateVideoReviewRevision(
          tx,
          id,
          Math.max(previous.revision, current.retiredRevision) + 1
        ),
        updatedAt: now,
      });
      await admitWorkspaceSources(tx, previous, workspace, !initial, prepared);
      await retireReleasedSources(tx, previous, workspace, physicalDelete);
      const draft = captured.draft
        ? {
            ...captured.draft,
            revision: (current.snapshot.draft?.revision ?? 0) + 1,
            updatedAt: now,
          }
        : null;
      if (draft && !Number.isSafeInteger(draft.revision)) throw new VideoWorkspaceError('invalid');
      if (draft) await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).put(draft);
      else await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(id);
      if (initial?.original) await completeFirstReviewSave(tx, id, initial.original, media);
      return { workspace, draft };
    });
  });
}

async function readRampCopyTarget(
  tx: WriteTransaction,
  id: string,
  generation: string,
  format: RampWorkspace['formatVersion']
): Promise<RampWorkspaceSnapshot | null> {
  if (
    (await readVideoReviewIdentity(tx, 'retired-project', id)) !== null ||
    (await readVideoReviewIdentity(tx, 'restored-project', id)) !== null ||
    (await tx.objectStore(MEDIA_LIBRARY_STORE).get(id)) !== undefined
  )
    throw new VideoWorkspaceError('conflict');
  const { head, rows } = await readWorkspaceStorage(tx, id);
  if (head === undefined) {
    if (
      rows.length ||
      (await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).get(id)) !== undefined ||
      (await tx.objectStore(THUMBNAILS_STORE).get(id)) !== undefined
    )
      throw new VideoWorkspaceError('conflict');
    return null;
  }
  if (!isRecord(head) || head['generation'] !== generation)
    throw new VideoWorkspaceError('conflict');
  const { workspace, draft } = (await observeFullWorkspace(tx, id)).snapshot;
  if (
    !isRampWorkspace(workspace) ||
    workspace.formatVersion !== format ||
    workspace.generation !== generation
  )
    throw new VideoWorkspaceError('conflict');
  return { workspace, draft };
}

/** Bind the copy generation to exactly one command before waiting for lifecycle exclusion. */
export function prepareRampWorkspaceCopy(
  opening: RampWorkspaceOpening,
  options: VideoWorkspaceCopyOptions
): PreparedRampWorkspaceCopy {
  const basis = fullOpenings.get(opening);
  if (!basis || basis.initial) throw new VideoWorkspaceError('conflict');
  const { observed } = basis;
  const previous = observed.snapshot.workspace;
  if (!isRampWorkspace(previous)) throw new VideoWorkspaceError('invalid');
  const request = structuredClone(options);
  const { newProjectId } = request;
  if (!newProjectId || newProjectId === previous.aggregateId)
    throw new VideoWorkspaceError('invalid');
  const generation = crypto.randomUUID();
  return {
    newProjectId,
    commit: () =>
      runWithDurableAssetLifecycleLock((permit) =>
        runReviewWorkspaceWriteTransaction(permit, async (tx) => {
          if (await readEnabledCaptureProfile(tx)) throw new VideoWorkspaceError('conflict');
          const current = await observeFullWorkspace(tx, previous.aggregateId);
          if (!sameReviewWorkspaceValue(current, observed))
            throw new VideoWorkspaceError('conflict');
          const existing = await readRampCopyTarget(
            tx,
            newProjectId,
            generation,
            previous.formatVersion
          );
          if (existing) return existing;
          const workspace = await writeRampWorkspaceCopy(tx, previous, request, generation);
          return { workspace, draft: null };
        })
      ),
  };
}
