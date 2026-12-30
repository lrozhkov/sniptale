import { rampProjectTarget } from '../../composition/persistence/review-workspaces/contracts';
import { runWithNativePublicationResources } from '../sync-transfer/editing-admission';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import {
  initDB,
  SCENARIO_EXPORTS_STORE,
} from '../../composition/persistence/infrastructure/indexed-db/core';
import { parseScenarioExportEntry } from '../../composition/persistence/scenario/read-guards';
import type { SyncNativeEditingRoot } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { listTrashedVideoWorkspaceSummaries } from '../../composition/persistence/review-workspaces/summaries';
import { listTrashedImageWorkspaceProjects } from '../../composition/persistence/image-workspaces/trash-queries';
import { deleteImageWorkspaceProject } from '../../composition/persistence/image-aggregates';
import {
  type RampProjectGuard,
  deleteVideoWorkspaceProject,
  renameVideoWorkspaceProject,
} from '../../composition/persistence/review-workspaces/project-commands';
import { createMaintenanceLog } from '../../composition/persistence/library-lifecycle/maintenance-log';
import type { MaintenanceLogCode } from '../../composition/persistence/library-lifecycle/maintenance-log-model';
import type { LocalStoragePolicy } from '../../contracts/settings';
import type { LibraryLifecycle } from '../../composition/persistence/library-lifecycle/contracts';
import type { LibraryTrashTarget } from '../../composition/persistence/library-lifecycle/trash';
import {
  moveStoredItemsToTrash,
  restoreStoredItemsFromTrash,
  runWithTrashedStoredItem,
  runWithStoredItemLifecycle,
  StaleTrashItemError,
} from '../../composition/persistence/library-lifecycle/trash';
import type { MediaTrashAdmission } from '../../composition/persistence/media-library/contracts';
import { listTrashedMediaLibrary } from '../../composition/persistence/media-library';
import {
  MediaAssetDeletionBlockedError,
  PrimaryMediaAssetDeleteError,
  StaleMediaAssetDeletePreviewError,
} from '../../composition/persistence/media-library/deletion-errors';
import { listTrashedVideoProjectEntries } from '../../composition/persistence/projects';
import {
  listCommittedScenarioTrashHeads,
  readCommittedScenarioProjectEntry,
  listScenarioExportsByProject,
  deleteScenarioExport,
  type ScenarioTrashHead,
} from '../../composition/persistence/scenario/projects';
import {
  deleteMediaThumbnail,
  listCollectableProjectOriginalIds,
  MediaLibraryDeleteError,
} from '../../composition/persistence/media-library/index.library.ts';
import { deleteScenarioProjectRecord } from '../../composition/persistence/scenario/store/public';
import {
  listMediaAssetProjectUsage,
  listMediaAssetProjectUsageBatch,
  type MediaAssetProjectUsage,
} from '../../composition/persistence/media-library/usage';
import { deleteMediaLibraryAssetsBatchSafely } from './store';
import { purgePersistedVideoProject } from './video-projects';
import { tryCollectProjectOriginal } from './project-original-cleanup';
import { publishMediaHubLibraryChanged } from '../../features/media-hub/events';

const maintenanceLog = createMaintenanceLog();
const TRASH_CLEANUP_PUBLISH_BATCH_SIZE = 32;
const TRASH_CLEANUP_USAGE_BATCH_SIZE = 32;

/** A deletion preview is bound to the exact trash admission seen by the user. */
interface TrashDeletionTarget {
  target: LibraryTrashTarget;
  trashedAt: number;
  automaticMediaAdmission?: MediaTrashAdmission;
}

async function withTrashPublicationResources(
  targets: readonly LibraryTrashTarget[],
  operation: () => Promise<void>
): Promise<void> {
  await runWithAssetResourceRead(async () => {
    const roots: SyncNativeEditingRoot[] = [];
    for (const target of targets) {
      if (target.kind === 'image-project') {
        roots.push({ rootKind: 'image-project', rootId: target.id });
        continue;
      }
      if (target.kind === 'scenario-export') {
        const db = await initDB();
        const entry = parseScenarioExportEntry(await db.get(SCENARIO_EXPORTS_STORE, target.id));
        if (!entry) throw new StaleTrashItemError();
        roots.push({ rootKind: 'scenario-project', rootId: entry.projectId });
      } else {
        roots.push({
          rootKind: target.kind === 'quick-edit-project' ? 'video-review' : target.kind,
          rootId: target.id,
        });
      }
    }
    await runWithNativePublicationResources(roots, operation);
  });
}

export async function moveLibraryItemsToTrash(targets: LibraryTrashTarget[]): Promise<void> {
  await withTrashPublicationResources(targets, () => moveStoredItemsToTrash(targets));
  publishTrashLifecycleChange(targets);
}

export async function restoreLibraryTrashItems(targets: LibraryTrashTarget[]): Promise<void> {
  await withTrashPublicationResources(targets, () => restoreStoredItemsFromTrash(targets));
  publishTrashLifecycleChange(targets);
}

function publishTrashLifecycleChange(targets: readonly LibraryTrashTarget[]): void {
  publishMediaHubLibraryChanged(
    'update',
    targets.map((target) => target.id),
    targets.length > 0 && targets.every((target) => target.kind === 'media')
      ? 'media-lifecycle'
      : undefined
  );
}

/** Confirmed manual purge retains the media owner's project usage revalidation. */
export async function permanentlyDeleteTrashItem(
  entry: TrashDeletionTarget,
  expectedUsage?: readonly MediaAssetProjectUsage[]
): Promise<void> {
  await deleteTrashedLibraryItem(entry, expectedUsage ?? []);
}

async function deleteTrashedLibraryItem(
  entry: TrashDeletionTarget,
  expectedUsage?: readonly MediaAssetProjectUsage[],
  onCommittedDelete?: (ids: readonly string[]) => void
): Promise<void> {
  await runWithTrashedStoredItem(entry.target, entry.trashedAt, async () => {
    await deleteLibraryTarget(
      entry.target,
      expectedUsage,
      true,
      entry.automaticMediaAdmission,
      onCommittedDelete
    );
  });
  if (entry.target.kind !== 'media') {
    publishMediaHubLibraryChanged('delete', [entry.target.id]);
  }
}

/** Release only the confirmed root through its existing aggregate/resource owner. */
async function deleteLibraryTarget(
  target: LibraryTrashTarget,
  expectedUsage?: readonly MediaAssetProjectUsage[],
  releaseUnclaimedOriginal = true,
  automaticTrashAdmission?: MediaTrashAdmission,
  onCommittedDelete?: (ids: readonly string[]) => void
): Promise<void> {
  if (target.kind === 'media') {
    if (automaticTrashAdmission !== undefined) {
      await deleteMediaLibraryAssetsBatchSafely([target.id], undefined, {
        automaticTrashAdmission,
        onCommittedDelete,
      });
    } else {
      await deleteMediaLibraryAssetsBatchSafely(
        [target.id],
        expectedUsage ? new Map([[target.id, expectedUsage]]) : undefined
      );
    }
  } else if (target.kind === 'quick-edit-project') {
    const sourceId = await deleteVideoWorkspaceProject(
      target.id,
      target.expectedRevision,
      ...(target.ramp ? ([target.ramp] as const) : ([] as const))
    );
    if (releaseUnclaimedOriginal) await tryCollectProjectOriginal(sourceId);
  } else if (target.kind === 'image-project') {
    const sourceId = await deleteImageWorkspaceProject(
      target.id,
      target.expectedRevision,
      target.expectedLifecycleUpdatedAt
    );
    if (releaseUnclaimedOriginal) await tryCollectProjectOriginal(sourceId);
  } else if (target.kind === 'scenario-project') {
    const sourceIds = await deleteScenarioProjectRecord(target.id);
    if (releaseUnclaimedOriginal)
      for (const sourceId of sourceIds) await tryCollectProjectOriginal(sourceId);
  } else if (target.kind === 'video-project') {
    await purgePersistedVideoProject(target.id, {
      preserveExports: true,
      releaseUnclaimedOriginal,
    });
  } else {
    await deleteScenarioExport(target.id);
    await deleteMediaThumbnail(`scenario-export:${target.id}`);
  }
}

/** Recover interrupted last-project deletion independently of Trash expiration policy. */
export async function cleanupProjectOriginals(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  for (const id of await listCollectableProjectOriginalIds(signal)) {
    if (signal.aborted) return;
    await tryCollectProjectOriginal(id);
  }
}

/** Explicitly confirmed manual deletion accepts both active and retained Trash roots. */
export async function permanentlyDeleteLibraryItem(
  entry: {
    target: LibraryTrashTarget;
    lifecycle: Pick<LibraryLifecycle, 'updatedAt' | 'trashedAt'>;
    releaseUnclaimedOriginal?: boolean;
  },
  expectedUsage?: readonly MediaAssetProjectUsage[]
): Promise<void> {
  await runWithStoredItemLifecycle(entry.target, entry.lifecycle, () =>
    deleteLibraryTarget(entry.target, expectedUsage ?? [], entry.releaseUnclaimedOriginal)
  );
  if (entry.target.kind !== 'media') {
    publishMediaHubLibraryChanged('delete', [entry.target.id]);
  }
}

const blockedMediaRetentionCodes = {
  'scenario-busy': 'busy',
  'pending-publication': 'publication',
  'retained-history': 'in-use',
  'invalid-graph': 'invalid',
  'source-unavailable': 'invalid',
  'unsupported-source': 'invalid',
} as const satisfies Record<MediaAssetDeletionBlockedError['reason'], MaintenanceLogCode>;

function trashRetentionCode(error: unknown): MaintenanceLogCode | undefined {
  const cause = error instanceof MediaLibraryDeleteError ? error.cause : error;
  if (cause instanceof StaleTrashItemError || cause instanceof StaleMediaAssetDeletePreviewError)
    return 'conflict';
  if (cause instanceof PrimaryMediaAssetDeleteError) return 'in-use';
  if (cause instanceof MediaAssetDeletionBlockedError)
    return blockedMediaRetentionCodes[cause.reason];
}

async function readTrashCandidateUsage(ids: readonly string[]) {
  // A failed snapshot has no admissible results. Retry its IDs individually.
  const usage = await listMediaAssetProjectUsageBatch(ids).catch(() => undefined);
  return usage && ids.every((id) => usage.has(id)) ? usage : undefined;
}

async function collectScenarioTrashCandidates(
  scenarioHeads: readonly ScenarioTrashHead[],
  cutoff: number,
  signal?: AbortSignal
): Promise<{ candidates: TrashDeletionTarget[]; failedCount: number }> {
  const exportsByProject = await listScenarioExportsByProject(scenarioHeads.map((item) => item.id));
  if (signal?.aborted) return { candidates: [], failedCount: 0 };
  let failedCount = 0;
  const scenarioProjectCandidates: TrashDeletionTarget[] = [];
  const scenarioExportCandidates: TrashDeletionTarget[] = [];
  for (const head of scenarioHeads) {
    const expiredProjectTrashedAt =
      head.lifecycle?.trashedAt !== undefined && head.lifecycle.trashedAt <= cutoff
        ? head.lifecycle.trashedAt
        : undefined;
    const expiredExports: Array<{ id: string; trashedAt: number }> = [];
    for (const item of exportsByProject.get(head.id) ?? []) {
      const trashedAt = item.trashState?.trashedAt;
      if (trashedAt !== undefined && trashedAt <= cutoff) {
        expiredExports.push({ id: item.id, trashedAt });
      }
    }
    if (expiredProjectTrashedAt === undefined && expiredExports.length === 0) continue;
    if (signal?.aborted) break;
    let entry: Awaited<ReturnType<typeof readCommittedScenarioProjectEntry>>;
    try {
      entry = await readCommittedScenarioProjectEntry(head.id);
    } catch {
      if (signal?.aborted) break;
      failedCount += 1;
      continue;
    }
    if (signal?.aborted) break;
    if (!entry || entry.id !== head.id) continue;
    if (expiredProjectTrashedAt !== undefined) {
      scenarioProjectCandidates.push({
        target: { kind: 'scenario-project', id: head.id },
        trashedAt: expiredProjectTrashedAt,
      });
    }
    // A changed parent needs a new coherent inventory before admitting its exports.
    if (entry.workspaceRevision !== head.workspaceRevision) continue;
    for (const item of expiredExports) {
      scenarioExportCandidates.push({
        target: { kind: 'scenario-export', id: item.id },
        trashedAt: item.trashedAt,
      });
    }
  }
  return {
    candidates: [...scenarioProjectCandidates, ...scenarioExportCandidates],
    failedCount,
  };
}

/** Explicit Gallery maintenance; never run from a persistence read API. */
export async function cleanupLibraryTrash(
  policy: LocalStoragePolicy,
  now = Date.now(),
  signal?: AbortSignal
): Promise<{ failedCount: number }> {
  if (signal?.aborted || !policy.trashCleanupEnabled) return { failedCount: 0 };
  const cutoff = now - (policy.trashRetentionDays ?? 30) * 86_400_000;
  const options = { maxTrashedAt: cutoff, ...(signal ? { signal } : {}) };
  const inventories = await Promise.all([
    listTrashedMediaLibrary({
      ...options,
      includeProjectRetained: true,
      includeThumbnailPresence: false,
    }),
    listTrashedVideoProjectEntries(options),
    listCommittedScenarioTrashHeads(),
    listTrashedVideoWorkspaceSummaries(options),
    listTrashedImageWorkspaceProjects(options),
  ]).catch((error: unknown) => {
    if (signal?.aborted) return null;
    throw error;
  });
  if (!inventories || signal?.aborted) return { failedCount: 0 };
  const [media, videos, scenarioHeads, quickEdits, images] = inventories;
  const scenarioTrash = await collectScenarioTrashCandidates(scenarioHeads, cutoff, signal);
  const candidates = scenarioTrash.candidates;
  let failedCount = scenarioTrash.failedCount;
  const append = (target: LibraryTrashTarget, trashedAt: number | undefined) => {
    if (trashedAt !== undefined && trashedAt <= cutoff) candidates.push({ target, trashedAt });
  };
  videos.forEach((item) =>
    append({ kind: 'video-project', id: item.id }, item.lifecycle?.trashedAt)
  );
  quickEdits.forEach((item) =>
    append(
      {
        kind: 'quick-edit-project',
        id: item.aggregateId,
        expectedRevision: item.revision,
        ...rampProjectTarget(item),
      },
      item.lifecycle.trashedAt
    )
  );
  images.forEach((item) =>
    append(
      {
        kind: 'image-project',
        id: item.aggregateId,
        expectedRevision: item.revision,
        expectedLifecycleUpdatedAt: item.lifecycle.updatedAt,
      },
      item.lifecycle.trashedAt
    )
  );
  const firstMediaIndex = candidates.length;
  for (const item of media) {
    const trashedAt = item.lifecycle?.trashedAt;
    if (trashedAt !== undefined && trashedAt <= cutoff) {
      candidates.push({
        target: { kind: 'media', id: item.id },
        trashedAt,
        automaticMediaAdmission: { trashedAt, originalSaveId: item.originalSaveId },
      });
    }
  }
  let deleted = 0;
  const retainedByCode = new Map<MaintenanceLogCode, number>();
  const retain = (code: MaintenanceLogCode) =>
    retainedByCode.set(code, (retainedByCode.get(code) ?? 0) + 1);
  const committedDeleteIds = new Set<string>();
  const flushCommittedDeletes = () => {
    if (committedDeleteIds.size === 0) return;
    publishMediaHubLibraryChanged('delete', [...committedDeleteIds]);
    committedDeleteIds.clear();
  };
  const recordCommittedDeletes = (ids: readonly string[]) => {
    for (const id of ids) committedDeleteIds.add(id);
  };
  let usageById: ReadonlyMap<string, readonly MediaAssetProjectUsage[]> | undefined;
  try {
    for (const [index, entry] of candidates.entries()) {
      if (signal) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted) break;
      try {
        if (entry.target.kind === 'media') {
          if ((index - firstMediaIndex) % TRASH_CLEANUP_USAGE_BATCH_SIZE === 0) {
            const ids = candidates
              .slice(index, index + TRASH_CLEANUP_USAGE_BATCH_SIZE)
              .map(({ target }) => target.id);
            usageById = await readTrashCandidateUsage(ids);
          }
          if (signal?.aborted) break;
          const usage =
            usageById?.get(entry.target.id) ?? (await listMediaAssetProjectUsage(entry.target.id));
          if (signal?.aborted) break;
          // The deletion owner rechecks candidates with no known consumer.
          if (usage.length > 0) {
            retain('in-use');
            continue;
          }
        }
        await deleteTrashedLibraryItem(entry, undefined, recordCommittedDeletes);
        deleted += 1;
      } catch (error) {
        const code = trashRetentionCode(error);
        if (code) {
          retain(code);
        } else {
          failedCount += 1;
        }
      }
      if (committedDeleteIds.size >= TRASH_CLEANUP_PUBLISH_BATCH_SIZE) flushCommittedDeletes();
    }
  } finally {
    flushCommittedDeletes();
  }
  for (const [code, retained] of retainedByCode)
    void maintenanceLog.append({ operation: 'trash', code, counts: { retained } });
  if (deleted)
    void maintenanceLog.append({ operation: 'trash', code: 'expired', counts: { deleted } });
  if (failedCount)
    void maintenanceLog.append({
      operation: 'trash',
      code: 'failed',
      counts: { failed: failedCount },
    });
  return { failedCount };
}

/** Publish a project rename only after its revisioned metadata commit. */
export async function renameQuickEditProject(
  id: string,
  expectedRevision: number,
  name: string,
  ...guard: [] | [RampProjectGuard]
): Promise<void> {
  await runWithNativePublicationResources([{ rootKind: 'video-review', rootId: id }], () =>
    renameVideoWorkspaceProject(id, expectedRevision, name, ...guard)
  );
  publishMediaHubLibraryChanged('update', [id]);
}
