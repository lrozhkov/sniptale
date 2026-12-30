import { parseAssetRef, parseAssetOwner } from '../../composition/persistence/assets/guards';
import {
  MAX_MEDIA_ARCHIVE_INFLATED_BYTES,
  MAX_MEDIA_ARCHIVE_ENTRIES,
} from '../../composition/archive-transfer/contracts';
import { initDB } from '../../composition/persistence/infrastructure/indexed-db/core';
import {
  ASSET_RESIDENCY_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  SCENARIO_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../../composition/persistence/infrastructure/indexed-db/core.stores';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import {
  sameConnectionBinding,
  sameConnectionScope,
  type SyncConnectionScope,
} from '../../composition/persistence/remote-connection/model';
import {
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import {
  NATIVE_EDITING_RESOURCE_STORES,
  collectNativeEditingResources,
  type NativeEditingRoot,
} from '../../composition/persistence/assets/editing-resources';
import { readAssetResidencyCopyInTransaction } from '../../composition/persistence/assets/residency';
import {
  assetResidencyCopyId,
  type AssetResidencyCopy,
} from '../../composition/persistence/assets/residency-records';
import { parseMediaLibraryEntry } from '../../composition/persistence/media-library/read-guards';
import type { MediaLibraryEntry } from '../../composition/persistence/media-library/contracts';
import type {
  SyncConnectionBinding,
  SyncConnectionIdentity,
} from '../../composition/persistence/remote-connection/model';
import type { AssetRef } from '../../composition/persistence/assets/contracts';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import {
  readAssetFile,
  createAggregateAssetReservation,
  discardPreparedAsset,
  MissingAssetObjectError,
  AssetObjectSizeMismatchError,
} from '../../composition/persistence/assets';
import { restoreVerifiedAssetObject } from '../../composition/persistence/assets/residency-maintenance';
import { stageRootObjects } from '../media-hub-backup/v6/staging';
import { scanSyncCatalog } from './catalog';
import {
  catalogCopiesForDigest,
  indexCatalogCopies,
  isUnavailablePhysicalCopy,
  type CatalogCopyIndex,
} from './residency-copy';
import type { SyncRemoteStore } from './remote-store';
import {
  parseScenarioProjectEntry,
  parseScenarioExportEntry,
} from '../../composition/persistence/scenario/read-guards';
import { readScenarioStorage } from '../../composition/persistence/scenario/storage';

/** One selected action shares this allowance across its physical remote object reads. */
export interface SyncDownloadAllowance {
  reserveObject(size: number): void;
}

/** Failed or missing reads keep their reservation until the selected action ends. */
export function createSyncDownloadAllowance(
  limits: { maxBytes: number; maxObjects: number } = {
    maxBytes: MAX_MEDIA_ARCHIVE_INFLATED_BYTES,
    maxObjects: MAX_MEDIA_ARCHIVE_ENTRIES,
  }
) {
  const { maxBytes, maxObjects } = limits;
  const bytes = createAggregateAssetReservation(maxBytes);
  if (!Number.isSafeInteger(maxObjects) || maxObjects <= 0)
    throw new Error('Sync download object limit must be a positive safe integer.');
  let objects = 0;
  function checkObject(size: number) {
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error('Sync download object size must be a non-negative safe integer.');
    if (objects >= maxObjects || size > maxBytes - bytes.getReservedBytes())
      throw new Error('Sync download allowance exceeded.');
  }
  return {
    checkObject,
    reserveObject(size: number) {
      checkObject(size);
      bytes.reserve(size);
      objects++;
    },
    usage: () => ({ bytes: bytes.getReservedBytes(), objects }),
    /** A serial action can only advance its counters across the executor boundary. */
    resume(usage: { bytes: number; objects: number }) {
      const current = bytes.getReservedBytes();
      if (
        !Number.isSafeInteger(usage.bytes) ||
        usage.bytes < current ||
        usage.bytes > maxBytes ||
        !Number.isSafeInteger(usage.objects) ||
        usage.objects < objects ||
        usage.objects > maxObjects ||
        (usage.objects === objects && usage.bytes !== current)
      )
        throw new Error('Invalid sync download allowance receipt.');
      bytes.reserve(usage.bytes - current);
      objects = usage.objects;
    },
  };
}

type Database = Awaited<ReturnType<typeof initDB>>;
type Resource =
  | { kind: 'opfs'; ref: AssetRef; copy: AssetResidencyCopy | null }
  | { kind: 'inline-image'; media: MediaLibraryEntry; copy: AssetResidencyCopy | null };
const STORES = [...new Set([...NATIVE_EDITING_RESOURCE_STORES, ASSET_RESIDENCY_STORE])];

type NativeResourcePurpose = 'editing' | 'backup' | 'cache' | 'original';

async function loadResources(
  db: Database,
  root: NativeEditingRoot,
  purpose: NativeResourcePurpose = 'editing'
): Promise<Resource[]> {
  const tx = db.transaction(STORES, 'readonly');
  const closure = await collectNativeEditingResources(tx, root, purpose);
  const resources: Resource[] = [];
  for (const ref of closure.refs)
    resources.push({
      kind: 'opfs',
      ref,
      copy: await readAssetResidencyCopyInTransaction(
        tx,
        assetResidencyCopyId({ kind: 'opfs', ref })
      ),
    });
  for (const mediaId of closure.inlineMediaIds) {
    const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
    if (!media || media.source.kind !== 'screenshot')
      throw new Error('Native editing source changed.');
    resources.push({
      kind: 'inline-image',
      media,
      copy: await readAssetResidencyCopyInTransaction(
        tx,
        assetResidencyCopyId({ kind: 'inline-image', mediaId })
      ),
    });
  }
  await tx.done;
  return resources;
}

async function localBytes(resource: Resource): Promise<Blob | null> {
  if (resource.kind === 'inline-image') return resource.media.blob ?? null;
  try {
    return await readAssetFile(resource.ref, resource.ref.assetId);
  } catch (error) {
    if (
      error instanceof MissingAssetObjectError ||
      (error instanceof AssetObjectSizeMismatchError && error.actualSize === 0) ||
      (error instanceof DOMException && error.name === 'NotFoundError')
    )
      return null;
    throw error;
  }
}

function recoveryCopy(resource: Resource, binding: SyncConnectionBinding): AssetResidencyCopy {
  const copy = resource.copy;
  if (
    !copy ||
    (copy.phase !== 'unloaded' && (copy.phase !== 'unloading' || copy.target.kind !== 'opfs')) ||
    !sameConnectionBinding(copy.remote.binding, binding)
  )
    throw new Error('Native editing recovery binding is unavailable.');
  if (
    resource.kind === 'opfs'
      ? copy.target.kind !== 'opfs' ||
        JSON.stringify(copy.target.ref) !== JSON.stringify(parseAssetRef(resource.ref))
      : copy.target.kind !== 'inline-image' ||
        copy.target.mediaId !== resource.media.id ||
        copy.target.createdAt !== resource.media.createdAt ||
        copy.target.workspaceRevision !== (resource.media.workspaceRevision ?? 0) ||
        copy.target.size !== resource.media.size ||
        copy.target.mimeType !== resource.media.mimeType
  )
    throw new Error('Native editing recovery source changed.');
  return copy;
}

/** Metadata-only policy check. This function neither obtains originals nor changes native records. */
export async function hasUnloadedNativeEditingRoot(root: NativeEditingRoot): Promise<boolean> {
  const db = await initDB();
  return (await loadResources(db, root)).some(
    (resource) => resource.copy !== null && resource.copy.phase !== 'resident'
  );
}

/** Existing local creation and missing-document flows retain their own opening behavior. */
export async function needsNativeEditingPreparation(
  root: NativeEditingRoot,
  purpose: NativeResourcePurpose = 'editing',
  selectionAllowance?: Pick<ReturnType<typeof createSyncDownloadAllowance>, 'checkObject'>
): Promise<boolean> {
  const db = await initDB();
  const store =
    root.rootKind === 'media'
      ? MEDIA_LIBRARY_STORE
      : root.rootKind === 'video-project'
        ? VIDEO_PROJECTS_STORE
        : root.rootKind === 'scenario-project'
          ? SCENARIO_PROJECTS_STORE
          : root.rootKind === 'image-project'
            ? IMAGE_WORKSPACES_STORE
            : VIDEO_WORKSPACES_STORE;
  const tx = db.transaction([...new Set([store, MEDIA_LIBRARY_STORE])], 'readonly');
  let present = (await tx.objectStore(store).get(root.rootId)) !== undefined;
  if (!present && root.rootKind === 'video-review')
    present = (await tx.objectStore(MEDIA_LIBRARY_STORE).get(root.rootId)) !== undefined;
  await tx.done;
  if (!present) return false;
  if (purpose !== 'original') return !(await isNativeEditingRootReady(root, purpose));
  // Check the bound size before IPC. The executor charges every physical attempt.
  const [resource] = await loadResources(db, root, purpose);
  if (!resource?.copy || resource.copy.phase === 'resident') return false;
  if (await localBytes(resource)) return false;
  selectionAllowance?.checkObject(
    resource.kind === 'opfs' ? resource.ref.size : resource.media.size
  );
  return true;
}

/** Local availability can admit an already committed editor opening without remote authorization or writes. */
export async function isNativeEditingRootReady(
  root: NativeEditingRoot,
  purpose: NativeResourcePurpose = 'editing'
): Promise<boolean> {
  const db = await initDB();
  return runWithAssetResourceRead(async () => {
    for (const resource of await loadResources(db, root, purpose))
      if (!(await localBytes(resource))) return false;
    return true;
  });
}

/** Recheck the admitted closure after an unsuccessful download. This does not grant
 * native readiness for export, backup or any resource outside the retained originals. */
export async function hasOnlyMissingReviewOriginals(
  root: { rootKind: 'video-review' | 'media'; rootId: string },
  retained: ReadonlySet<string>
): Promise<boolean> {
  const db = await initDB();
  return runWithAssetResourceRead(async () => {
    let missing = false;
    for (const resource of await loadResources(db, root)) {
      if (await localBytes(resource)) continue;
      if (resource.kind !== 'opfs' || !retained.has(resource.ref.assetId)) return false;
      missing = true;
    }
    return missing;
  });
}

interface NativePreparationArgs {
  binding: SyncConnectionBinding;
  authorization: SyncConnectionIdentity;
  remote: SyncRemoteStore;
  signal: AbortSignal;
  downloadAllowance?: SyncDownloadAllowance;
  onBytesRead?: (bytes: number) => void;
}

/** Explicit foreground preparation. The native editor retains its own reader during activation and editing. */
export async function prepareNativeEditingRoot(
  args: NativePreparationArgs & {
    root: NativeEditingRoot;
    purpose?: NativeResourcePurpose;
  }
): Promise<{ downloaded: number }> {
  const root = structuredClone(args.root);
  if (args.purpose !== 'original')
    return prepareNativeResources(args, (db) => loadResources(db, root, args.purpose));
  // An ID can be reused during the GET. Only the original binding may consume the staged body.
  let expected: string | undefined;
  const load = async (db: Database) => {
    const resources = await loadResources(db, root, 'original');
    const resource = resources[0]!;
    const stamp = JSON.stringify([
      resource.kind === 'opfs'
        ? resource.ref
        : [
            resource.media.id,
            resource.media.createdAt,
            resource.media.workspaceRevision,
            resource.media.mimeType,
            resource.media.size,
          ],
      resource.copy?.target,
      resource.copy?.operationId,
      resource.copy?.remote,
    ]);
    if (expected !== undefined && expected !== stamp)
      throw new Error('Selected original source changed.');
    expected = stamp;
    return resources;
  };
  return prepareNativeResources(args, load, async (db) => {
    await load(db);
  });
}

/** A stored unload key can predate a repair. Retry only after clean staging failure. */
async function stageNativeCopy(
  remote: AssetResidencyCopy['remote'],
  size: number,
  signal: AbortSignal,
  stage: (key: string) => ReturnType<typeof stageRootObjects>,
  alternatives: () => Promise<CatalogCopyIndex>
) {
  try {
    return await stage(remote.key);
  } catch (original) {
    signal.throwIfAborted();
    if (!isUnavailablePhysicalCopy(original)) throw original;
    const index = await alternatives();
    for (const candidate of catalogCopiesForDigest(index, remote.sha256, size)) {
      if (candidate.remoteKey === remote.key) continue;
      signal.throwIfAborted();
      try {
        return await stage(candidate.remoteKey);
      } catch (error) {
        signal.throwIfAborted();
        if (!isUnavailablePhysicalCopy(error)) throw error;
      }
    }
    throw original;
  }
}

async function prepareNativeResources(
  args: NativePreparationArgs,
  load: (db: Database) => Promise<Resource[]>,
  assertCurrent?: (db: Database) => Promise<void>
): Promise<{ downloaded: number }> {
  const binding = structuredClone(args.binding);
  const authorization = structuredClone(args.authorization);
  const allowance = args.downloadAllowance ?? createSyncDownloadAllowance();
  let alternatives: CatalogCopyIndex | undefined;
  const db = await initDB();
  return runWithPersistenceMutationTransition((transition) =>
    runWithAssetResourceRead(async () => {
      args.signal.throwIfAborted();
      const resources = await load(db);
      let downloaded = 0;
      for (const resource of resources) {
        args.signal.throwIfAborted();
        const existing = await localBytes(resource);
        if (existing && (!resource.copy || resource.copy.phase === 'resident')) continue;
        const copy = recoveryCopy(resource, binding);
        const restore = async (sourceBlob: Blob) => {
          await assertCurrent?.(db);
          args.signal.throwIfAborted();
          const result = await restoreVerifiedAssetObject(
            { copy, sourceBlob, authorization, signal: args.signal },
            { persistenceTransitionPermit: transition }
          );
          if (result === 'busy') throw new Error('Native editing source is busy.');
        };
        if (existing) {
          await restore(existing);
          continue;
        }
        const target = copy.target;
        const object = {
          objectId: 'residency-original',
          path: copy.remote.key,
          filename: resource.kind === 'opfs' ? resource.ref.assetId : resource.media.filename,
          mimeType: target.kind === 'opfs' ? target.ref.mimeType : target.mimeType,
          size: target.kind === 'opfs' ? target.ref.size : target.size,
        };
        const staged = await stageNativeCopy(
          copy.remote,
          object.size,
          args.signal,
          (key) =>
            stageRootObjects({
              objects: [object],
              expectedSha256: new Map([[object.objectId, copy.remote.sha256]]),
              signal: args.signal,
              transitionPermit: transition,
              ...(args.onBytesRead ? { onBytesRead: (bytes) => args.onBytesRead?.(bytes) } : {}),
              async readObject() {
                await assertCurrent?.(db);
                args.signal.throwIfAborted();
                allowance.reserveObject(object.size);
                const stream = await args.remote.read(key, args.signal);
                return { pipeTo: (sink, signal) => stream.pipeTo(sink, signal ? { signal } : {}) };
              },
            }),
          async () => {
            await assertCurrent?.(db);
            if (!alternatives)
              alternatives = indexCatalogCopies(
                await scanSyncCatalog(args.remote, binding.spaceId, args.signal),
                binding.spaceId
              );
            return alternatives;
          }
        );
        let failed = false;
        let failure: unknown;
        try {
          const source = staged[0];
          if (!source || staged.length !== 1)
            throw new Error('Native editing staging is incomplete.');
          await restore(await readAssetFile(source.ref, object.filename));
          downloaded++;
        } catch (error) {
          failed = true;
          failure = error;
        }
        const cleanup = await Promise.allSettled(
          staged.map((item) => discardPreparedAsset(item.ref.assetId))
        );
        const failures: unknown[] = [];
        for (const result of cleanup)
          if (result.status === 'rejected') failures.push(result.reason);
        if (failures.length)
          throw new AggregateError(
            [...(failed ? [failure] : []), ...failures],
            'Native editing staging cleanup failed.'
          );
        if (failed) throw failure;
      }
      // A current closure with missing dependencies cannot be reported ready after a concurrent native edit.
      for (const resource of await load(db)) {
        args.signal.throwIfAborted();
        if (!(await localBytes(resource)))
          throw new Error('Native editing dependencies changed during preparation.');
      }
      args.signal.throwIfAborted();
      return { downloaded };
    })
  );
}

type ScenarioHtmlTarget = { projectId: string; exportId: string };
const SCENARIO_HTML_RESOURCE_STORES = [
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  SCENARIO_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_RESIDENCY_STORE,
];

async function loadScenarioHtmlResource(db: Database, target: ScenarioHtmlTarget) {
  const tx = db.transaction(SCENARIO_HTML_RESOURCE_STORES, 'readonly');
  const project = parseScenarioProjectEntry(
    (await readScenarioStorage(tx, target.projectId)).logical
  );
  const entry = parseScenarioExportEntry(
    await tx.objectStore(SCENARIO_EXPORTS_STORE).get(target.exportId)
  );
  const ref = entry?.html
    ? parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(entry.html.assetId))
    : null;
  const owner = parseAssetOwner(
    await tx.objectStore(ASSET_OWNERS_STORE).get(['scenario-export', target.exportId, 'body'])
  );
  const copy = ref
    ? await readAssetResidencyCopyInTransaction(tx, assetResidencyCopyId({ kind: 'opfs', ref }))
    : null;
  await tx.done;
  if (
    !project ||
    project.id !== target.projectId ||
    !entry ||
    entry.id !== target.exportId ||
    entry.projectId !== project.id ||
    entry.trashState?.trashedAt !== undefined ||
    entry.format !== 'html' ||
    !entry.html ||
    !ref ||
    ref.assetId !== entry.html.assetId ||
    ref.size !== entry.size ||
    !/^text\/html(?:;charset=utf-8)?$/iu.test(ref.mimeType) ||
    !owner ||
    owner.ownerKind !== 'scenario-export' ||
    owner.ownerId !== entry.id ||
    owner.role !== 'body' ||
    owner.assetId !== ref.assetId
  )
    return null;
  return {
    stamp: JSON.stringify([
      project.id,
      project.createdAt,
      entry.id,
      entry.projectId,
      entry.createdAt,
      entry.html,
      entry.size,
      ref,
    ]),
    resource: { kind: 'opfs' as const, ref, copy },
  };
}

/** Check a missing body before IPC. The executor reserves every physical attempt. */
export async function inspectSelectedScenarioExport(
  target: ScenarioHtmlTarget,
  allowance?: Pick<ReturnType<typeof createSyncDownloadAllowance>, 'checkObject'>
): Promise<string> {
  const db = await initDB();
  const current = await loadScenarioHtmlResource(db, target);
  if (!current) throw new Error('Missing selected Scenario HTML.');
  if (allowance && !(await localBytes(current.resource)))
    allowance.checkObject(current.resource.ref.size);
  return current.stamp;
}

/** The chosen historical body has its own immutable identity, independent of editing readiness. */
export async function isNativeScenarioExportReady(target: ScenarioHtmlTarget): Promise<boolean> {
  const selected = { ...target };
  const db = await initDB();
  return runWithAssetResourceRead(async () => {
    const current = await loadScenarioHtmlResource(db, selected);
    if (!current || !(await localBytes(current.resource))) return false;
    const latest = await loadScenarioHtmlResource(db, selected);
    return latest !== null && latest.stamp === current.stamp;
  });
}

/** Restore one selected immutable saved HTML file without reading its editing or sibling closure. */
export async function prepareNativeScenarioExport(
  args: NativePreparationArgs & ScenarioHtmlTarget
): Promise<{ downloaded: number }> {
  const target = { projectId: args.projectId, exportId: args.exportId };
  let expected: Awaited<ReturnType<typeof loadScenarioHtmlResource>> | undefined;
  const load = async (db: Database): Promise<Resource[]> => {
    const current = await loadScenarioHtmlResource(db, target);
    if (!current) throw new Error('Selected Scenario HTML is unavailable.');
    if (expected) {
      const copy = expected.resource.copy;
      const completed = copy ? { ...copy, revision: copy.revision + 1, phase: 'resident' } : null;
      if (
        current.stamp !== expected.stamp ||
        (JSON.stringify(current.resource.copy) !== JSON.stringify(copy) &&
          JSON.stringify(current.resource.copy) !== JSON.stringify(completed))
      )
        throw new Error('Selected Scenario HTML source changed.');
    } else expected = current;
    return [current.resource];
  };
  return prepareNativeResources(args, load, async (db) => {
    await load(db);
  });
}

/** Reuse an incoming checked staging body to recover a shared original, without another GET or new native identity. */
export async function restoreStagedNativeOriginal(args: {
  ref: AssetRef;
  sourceRef: AssetRef;
  sha256: string;
  scope: SyncConnectionScope;
  transitionPermit: PersistenceMutationTransitionPermit;
  signal: AbortSignal;
}): Promise<boolean> {
  if (args.ref.assetId === args.sourceRef.assetId)
    throw new Error('Native original recovery requires a separate staging identity.');
  const db = await initDB();
  const tx = db.transaction([ASSET_RESIDENCY_STORE], 'readonly');
  const copy = await readAssetResidencyCopyInTransaction(
    tx,
    assetResidencyCopyId({ kind: 'opfs', ref: args.ref })
  );
  await tx.done;
  if (
    !copy ||
    copy.target.kind !== 'opfs' ||
    (copy.phase !== 'unloaded' && copy.phase !== 'unloading') ||
    copy.remote.sha256 !== args.sha256
  )
    return false;
  const connection = await loadSyncConnection();
  if (
    !connection ||
    connection.phase !== 'active' ||
    !sameConnectionScope(connection.binding, args.scope)
  )
    throw new Error('Native original recovery authorization changed.');
  const checked = recoveryCopy({ kind: 'opfs', ref: args.ref, copy }, connection.binding);
  const sourceBlob = await readAssetFile(args.sourceRef, args.ref.assetId);
  await restoreVerifiedAssetObject(
    { copy: checked, sourceBlob, authorization: connection.identity, signal: args.signal },
    { persistenceTransitionPermit: args.transitionPermit }
  );
  return true;
}
