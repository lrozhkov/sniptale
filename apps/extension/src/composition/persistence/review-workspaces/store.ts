import { captureCheckpointReceiptInTransaction } from '../sync-capture/checkpoints';
import type { SyncCheckpointReceipt } from '../sync-capture/contracts';
import {
  captureVideoReviewInTransaction,
  allocateVideoReviewRevision,
  assertUnusedVideoReviewIdentity,
} from '../sync-capture/capture';
import { materializeVideoWorkspaceProject } from './project-metadata';
import { moveReviewWorkspaceCursor, resolveReviewWorkspaceHistoryCursor } from './history-cursor';
import type { MediaLibraryEntry } from '../media-library/contracts';
import {
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  type PhysicalDeleteAssetOperation,
} from '../assets';
import { enqueuePrivateSourceRetirement } from '../assets/private-source-retention';
import {
  readWorkspaceStorage,
  readWorkspaceStorageWithInspection,
  readWorkspaceEffectSnapshots,
  replaceWorkspaceStorage,
  writeWorkspaceStorage,
  type WorkspaceStorageRead,
} from './storage';
import { usageReferenceKey, USAGE_INDEX_MARKER } from '../media-library/usage-index-keys';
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
  ReviewAnnotationEffectUnavailableError,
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
  areNewReviewSourcesAvailable,
  readReviewReadySources,
  promoteReviewSourceLifecycles,
  promoteReviewPrimarySourceLifecycles,
  verifyReviewAnnotationEffectSources,
} from './new-reference-admission';
import {
  RECORDING_TELEMETRY_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  SCENARIO_ASSETS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  THUMBNAILS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  ASSET_OPERATIONS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { parseRecordingEntry } from '../recordings/index.guards';
import { parseProjectAssetEntry, parseProjectExportEntry } from '../projects/read-guards';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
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
import {
  inspectVideoWorkspace,
  parseAdmittedVideoWorkspace,
  parseVideoWorkspace,
  parseVideoWorkspaceDraft,
  prepareCanonicalVideoWorkspaceAppend,
  prepareCanonicalWarmVideoWorkspaceSave,
  takeAdmittedVideoWorkspaceDocument,
} from './parser';
import { readVideoReviewIdentity } from './identity';

const stores = [
  RECORDING_TELEMETRY_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  THUMBNAILS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  ASSET_OPERATIONS_STORE,
];
type Database = Awaited<ReturnType<typeof initDB>>;
type Transaction = ReturnType<Database['transaction']>;
function beginWriteTransaction(db: Database) {
  return db.transaction(stores, 'readwrite', { durability: 'strict' });
}
type WriteTransaction = ReturnType<typeof beginWriteTransaction>;

function indexedWorkspace(workspace: VideoWorkspace) {
  const keys = new Set([
    USAGE_INDEX_MARKER,
    usageReferenceKey('library-asset', workspace.sourceMediaId ?? workspace.aggregateId),
  ]);
  for (const ref of collectReviewAssetReferences(workspace)) {
    if (ref.startsWith('project-asset:'))
      keys.add(usageReferenceKey('project-asset', ref.slice('project-asset:'.length)));
  }
  return { ...workspace, usageReferenceKeys: [...keys] };
}

async function readSourceAssetId(tx: Transaction, aggregateId: string): Promise<string> {
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(aggregateId));
  if (!media || !media.mimeType.startsWith('video/'))
    throw new VideoWorkspaceError('missing-media');
  const source = media.source;
  const entry =
    source.kind === 'recording'
      ? parseRecordingEntry(await tx.objectStore(STORE_NAME).get(source.recordingId))
      : source.kind === 'project-asset'
        ? parseProjectAssetEntry(
            await tx.objectStore(PROJECT_ASSETS_STORE).get(source.projectAssetId)
          )
        : source.kind === 'project-export'
          ? parseProjectExportEntry(
              await tx.objectStore(PROJECT_EXPORTS_STORE).get(source.exportId)
            )
          : null;
  if (!entry) throw new VideoWorkspaceError('missing-media');
  return entry.assetId;
}

function readPhysicalStorageFormatVersion(
  head: unknown
): VideoWorkspaceStorageFormatVersion | undefined {
  if (!isRecord(head) || !('historyLength' in head)) return undefined;
  const version = head['formatVersion'];
  return version === 2 ||
    version === 3 ||
    version === 4 ||
    version === 5 ||
    version === 6 ||
    version === 7
    ? version
    : undefined;
}

function readTransientStorageFormat(
  value: unknown
): VideoWorkspaceStorageFormatVersion | undefined {
  if (!isRecord(value)) return undefined;
  const version = value['storageFormatVersion'];
  return version === 2 ||
    version === 3 ||
    version === 4 ||
    version === 5 ||
    version === 6 ||
    version === 7
    ? version
    : undefined;
}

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
    inspected ?? inspectVideoWorkspace(raw, operationLifetime, alignWith);
  if (!workspace || !document) throw new VideoWorkspaceError('invalid', failure ?? undefined);
  if (workspace.aggregateId !== aggregateId)
    throw new VideoWorkspaceError('invalid', { check: 'workspace-identity', reason: 'invalid' });
  const draft =
    rawDraft === undefined ? null : parseVideoWorkspaceDraft(rawDraft, workspace.source.duration);
  if (rawDraft !== undefined && (!draft || draft.aggregateId !== aggregateId)) {
    throw new VideoWorkspaceError('invalid', { check: 'draft', reason: 'invalid' });
  }
  if (
    workspace.sourceAssetId !==
    (await readSourceAssetId(tx, workspace.sourceMediaId ?? aggregateId))
  )
    throw new VideoWorkspaceError('changed-source');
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
    media: MediaLibraryEntry,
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
  const execute = async (
    prepared: ReviewReadySources,
    lifecyclePermit?: DurableAssetLifecyclePermit
  ) => {
    const physicalDelete = buildPhysicalDeleteOperation([]);
    const committed = await runWithIndexedDbMutation(async (db) => {
      const tx = beginWriteTransaction(db);
      try {
        const current = await readSnapshot(
          tx,
          aggregateId,
          previousOperationLifetime,
          previousAlignWith
        );
        const sourceMediaId =
          current?.snapshot.workspace.sourceMediaId ?? firstSourceMediaId ?? aggregateId;
        const media = parseMediaLibraryEntry(
          await tx.objectStore(MEDIA_LIBRARY_STORE).get(sourceMediaId)
        );
        if (!media || !media.mimeType.startsWith('video/'))
          throw new VideoWorkspaceError('missing-media');
        await promoteReviewPrimarySourceLifecycles(
          sourceMediaId,
          {
            media: tx.objectStore(MEDIA_LIBRARY_STORE),
            recordings: tx.objectStore(STORE_NAME),
          },
          Date.now()
        );
        const result = await operation(tx, prepared, physicalDelete, media, current);
        const checkpointReceipt = shouldCapture()
          ? await captureCheckpointReceiptInTransaction(
              tx,
              { rootKind: 'video-review', rootId: aggregateId },
              () => captureVideoReviewInTransaction(tx, aggregateId)
            )
          : null;
        if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
          await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);
        await tx.done;
        return preserveTransientStorageFormat(
          { ...result, ...(checkpointReceipt ? { checkpointReceipt } : {}) },
          readTransientStorageFormat(result)
        );
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* A failed transaction may already be inactive. */
        }
        await tx.done.catch(() => undefined);
        throw error;
      }
    });
    // Authored content is already committed; a physical failure retains its durable replay intent.
    if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
      await completePhysicalDeleteOperation(physicalDelete, lifecyclePermit).catch(() => undefined);
    return committed;
  };
  if (!admitsSources) return execute({ assets: new Map(), libraryAudioClaims: [] });
  const db = await initDB();
  return runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
    let prepared = await readReviewReadySources(aggregateId);
    if (effectSnapshots?.length) {
      const tx = db.transaction(
        [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE],
        'readonly'
      );
      let registry: ReviewAnnotationEffectSnapshot[] | null;
      try {
        registry = await readWorkspaceEffectSnapshots(tx, aggregateId, {
          allowMissingHead: firstSourceMediaId !== undefined,
        });
        await tx.done;
      } catch (error) {
        await tx.done.catch(() => undefined);
        throw error;
      }
      if (!registry) throw new VideoWorkspaceError('invalid');
      try {
        prepared = await verifyReviewAnnotationEffectSources(
          { effectSnapshots: registry },
          effectSnapshots,
          prepared
        );
      } catch (error) {
        if (
          error instanceof ReviewAnnotationEffectUnavailableError &&
          error.code === 'resource-unavailable'
        )
          throw new VideoWorkspaceError('missing-media');
        throw new VideoWorkspaceError('invalid');
      }
    }
    return execute(prepared, lifecyclePermit);
  });
}

type ReviewReadySources = Awaited<ReturnType<typeof readReviewReadySources>>;

function emptyVideoWorkspace(
  aggregateId: string,
  source: ReviewSource,
  media: MediaLibraryEntry,
  sourceAssetId: string,
  now: number,
  revision: number
): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  const legacy = parseVideoWorkspace({
    aggregateId,
    generation: crypto.randomUUID(),
    ...(aggregateId !== media.id ? { sourceMediaId: media.id } : {}),
    formatVersion: 1,
    source,
    sourceAssetId,
    revision,
    history: [],
    cursor: 0,
    advanced: {
      ...advanced,
      ui: { ...advanced.ui, modeSelectionPending: true },
      background: { enabled: false, zoomBehavior: 'window' },
      presentation: createNewWorkspacePresentationSettings(),
    },
    createdAt: now,
    updatedAt: now,
  });
  if (!legacy) throw new VideoWorkspaceError('invalid');
  return promoteCompleteVideoWorkspace(legacy, media.filename);
}

/** Reads a saved project or prepares an in-memory editor without changing Library retention. */
export async function readVideoWorkspaceOpening(input: {
  aggregateId: string;
  sourceMediaId?: string;
  requireExisting?: boolean;
  source: ReviewSource;
  expectedSourceAssetId: string;
}): Promise<VideoWorkspaceOpening> {
  const source = parseReviewSource(input.source);
  if (!source) throw new VideoWorkspaceError('invalid');
  const db = await initDB();
  const tx = db.transaction(stores, 'readonly');
  const existing = await readSnapshot(tx, input.aggregateId);
  if (input.requireExisting && !existing) throw new VideoWorkspaceError('conflict');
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
        1
      ),
      draft: null,
    },
    original: { mediaId, createdAt: media.createdAt, generation },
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
        indexedWorkspace(updated).usageReferenceKeys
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
      indexedWorkspace(workspace).usageReferenceKeys
    );
    return withVideoWorkspaceStorageFormat({ workspace, draft: null }, storageFormatVersion);
  });
}

/** Create a sibling with its own ID and retain the current project at its original ID. */
export async function createVideoWorkspaceProject(args: {
  aggregateId: string;
  expectedRevision: number;
  expectedSourceAssetId: string;
  expectedGeneration: string | undefined;
  newProjectId: string;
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
    async (tx, _prepared, _physicalDelete, media, opened) => {
      if (!opened) throw new VideoWorkspaceError('conflict');
      const previous = opened.snapshot.workspace;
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
          existing.snapshot.workspace.sourceAssetId !== previous.sourceAssetId ||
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
      const workspace = await newVideoWorkspace(tx, args.newProjectId, previous.source, media, now);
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
        indexedWorkspace(workspace).usageReferenceKeys
      );
      await writeWorkspaceStorage(tx, {
        storage: opened.storage,
        previous,
        workspace: retained,
        mode: 'cursor',
        usageReferenceKeys: indexedWorkspace(retained).usageReferenceKeys,
      });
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

async function writeWarmFormat5Snapshot(
  tx: WriteTransaction,
  previous: VideoWorkspace,
  captured: VideoWorkspace,
  storage: WorkspaceStorageRead,
  physicalDelete: PhysicalDeleteAssetOperation,
  prepared: ReviewReadySources,
  currentDocument?: ReviewDocument
): Promise<WrittenWorkspace> {
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(captured.sourceMediaId ?? captured.aggregateId)
  );
  if (!media) throw new VideoWorkspaceError('missing-media');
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
  const project = materializeVideoWorkspaceProject(previous, media.filename).project;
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
  const admitted = parseVideoWorkspace({
    ...(mode === 'cursor'
      ? withoutVideoWorkspaceTyping(workspace)
      : pruneReviewAnnotationEffectSnapshots(
          mode === 'append' ? withoutVideoWorkspaceTyping(workspace) : workspace
        )),
    revision: workspace.revision + 1,
    updatedAt: Math.max(Date.now(), workspace.updatedAt),
  });
  if (!admitted) throw new VideoWorkspaceError('invalid');
  // Re-encode only after full before-state and redo admission; each accepted step keeps its identity.
  const unchanged =
    previous.formatVersion === 3 || previous.formatVersion === 4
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
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(encoded.sourceMediaId ?? encoded.aggregateId)
  );
  if (!media) throw new VideoWorkspaceError('missing-media');
  const retained: VideoWorkspace = {
    ...encoded,
    revision: await allocateVideoReviewRevision(tx, encoded.aggregateId, encoded.revision),
    formatVersion: 4,
    baseline: completeDocumentBaseline(encoded),
    project: materializeVideoWorkspaceProject(previous, media.filename).project,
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
  if (
    !(await areNewReviewSourcesAvailable(
      next,
      previous,
      {
        assets: tx.objectStore(PROJECT_ASSETS_STORE),
        media: tx.objectStore(MEDIA_LIBRARY_STORE),
      },
      prepared
    ))
  )
    throw new VideoWorkspaceError('missing-media');
  await promoteReviewSourceLifecycles(
    next,
    {
      assets: tx.objectStore(PROJECT_ASSETS_STORE),
      media: tx.objectStore(MEDIA_LIBRARY_STORE),
      recordings: tx.objectStore(STORE_NAME),
    },
    prepared
  );
  const storageFormatVersion = await writeWorkspaceStorage(tx, {
    previous,
    workspace: next,
    storage,
    mode,
    retentionStart:
      mode === 'replace' ? retainedWorkspaceReplacementStart(previous, next) : compacted.start,
    usageReferenceKeys: indexedWorkspace(next).usageReferenceKeys,
    currentDocument,
  });
  if (mode !== 'cursor') {
    const retained = collectReviewAssetReferences(next);
    await enqueuePrivateSourceRetirement(
      tx,
      [...collectReviewAssetReferences(previous)]
        .filter((reference) => !retained.has(reference))
        .map((reference) => reference.slice('project-asset:'.length)),
      physicalDelete
    );
  }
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
  const parsed = parseReviewOperation(args.operation, workspace.source.duration);
  if (!parsed) throw new VideoWorkspaceError('invalid');
  const operation =
    parsed.target === 'edit' ||
    parsed.target === 'editBatch' ||
    parsed.target === 'timelineDeleteBatch'
      ? {
          ...parsed,
          ...CANONICAL_REVIEW_EDIT_FLAGS,
          preserveResultText: true as const,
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
          storage.head['formatVersion'] === 7)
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
      (args.operation['target'] === 'advancedContent' ||
        args.operation['target'] === 'timelineDeleteBatch'),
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
  const change = parseVideoWorkspaceTypingChange(args.change);
  if (!change) throw new VideoWorkspaceError('invalid');
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, _media, current) => {
      const { snapshot, document, storage } = await requireSnapshot(
        current,
        args.expectedRevision,
        args.expectedSourceAssetId
      );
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
      const advanced = loadQuickEditAdvancedState(args.advanced);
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
      snapshot.workspace.source.duration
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

type SaveVideoWorkspaceSnapshotArgs = {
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
  const captured = parseAdmittedVideoWorkspace(args.workspace);
  if (!captured) throw new VideoWorkspaceError('invalid');
  const capturedDocument = takeAdmittedVideoWorkspaceDocument(captured);
  return mutate(
    args.aggregateId,
    async (tx, prepared, physicalDelete, media, admitted) => {
      const original = args.original;
      if (original) {
        if (
          admitted ||
          args.aggregateId === original.mediaId ||
          media.id !== original.mediaId ||
          args.expectedRevision !== 1 ||
          (await readVideoReviewIdentity(tx, 'retired-project', args.aggregateId)) !== null ||
          (await tx.objectStore(MEDIA_LIBRARY_STORE).get(args.aggregateId)) !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        await assertVideoReviewOriginalCurrent(tx, original, args.expectedSourceAssetId);
        if (
          captured.sourceMediaId !== original.mediaId ||
          !captured.generation ||
          (!captured.history.length && args.draft === null)
        )
          throw new VideoWorkspaceError('invalid');
        await assertUnusedVideoReviewIdentity(tx, args.aggregateId);
      }
      const { snapshot: current, storage } = original
        ? {
            snapshot: {
              workspace: {
                ...emptyVideoWorkspace(
                  args.aggregateId,
                  captured.source,
                  { ...media, filename: captured.project?.name ?? media.filename },
                  args.expectedSourceAssetId,
                  captured.createdAt,
                  args.expectedRevision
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
        workspace.sourceAssetId !== current.workspace.sourceAssetId ||
        workspace.sourceMediaId !== current.workspace.sourceMediaId ||
        JSON.stringify(workspace.source) !== JSON.stringify(current.workspace.source)
      )
        throw new VideoWorkspaceError('invalid');
      const parsedDraft =
        args.draft === null
          ? null
          : parseVideoWorkspaceDraft(args.draft, workspace.source.duration);
      if (args.draft !== null && (!parsedDraft || parsedDraft.aggregateId !== args.aggregateId))
        throw new VideoWorkspaceError('invalid');
      const isWarmFormat5 =
        !original &&
        isRecord(storage.head) &&
        (storage.head['formatVersion'] === 5 ||
          storage.head['formatVersion'] === 6 ||
          storage.head['formatVersion'] === 7) &&
        current.workspace.formatVersion === 4 &&
        current.workspace.baseline !== undefined &&
        workspace.formatVersion === 4 &&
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
      if (original && media.lifecycle?.storageClass === 'temporary') {
        const catalog = tx.objectStore(MEDIA_LIBRARY_STORE);
        const promoted = parseMediaLibraryEntry(await catalog.get(media.id));
        if (!promoted) throw new VideoWorkspaceError('missing-media');
        await catalog.put({ ...promoted, savedIndependently: false });
      }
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
