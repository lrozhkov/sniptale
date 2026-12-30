import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  ROW_REFERENCE_INDEX,
  UNKNOWN_HISTORY_REFERENCES,
  UNKNOWN_MEDIA_REFERENCES,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';
import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { materializeWorkspaceHead } from '../review-workspaces/storage';
import {
  mediaDependencyTarget,
  reviewReferencesForMedia,
  scenarioChildUsesMedia,
  type MediaDependencyTarget,
} from './dependencies';
import { parseScenarioAssetEntry } from '../scenario/read-guards';
import { IMAGE_WORKSPACES_STORE } from '../infrastructure/indexed-db/core.stores';

interface DependencyReadTransaction {
  objectStore(name: string): {
    get(key: IDBValidKey): Promise<unknown>;
    index(name: string): {
      getAll(key: IDBValidKey, count?: number): Promise<unknown[]>;
      getAllKeys?(key: IDBValidKey): Promise<IDBValidKey[]>;
    };
  };
}

type IndexLookup = (store: string, key: string) => Promise<unknown[]>;

function lookupIndex(tx: DependencyReadTransaction): IndexLookup {
  return (store, key) => tx.objectStore(store).index(ROW_REFERENCE_INDEX).getAll(key);
}

function readOnce<T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>) {
  const pending = cache.get(key);
  if (pending) return pending;
  const result = read();
  cache.set(key, result);
  return result;
}

/** Reuse unknown source evidence within the caller's unchanged Image workspace snapshot. */
export function createImageSourceClaimReader(tx: DependencyReadTransaction) {
  let unknownSources: Promise<unknown[]> | undefined;
  return async (mediaId: string) => {
    const index = tx.objectStore(IMAGE_WORKSPACES_STORE).index(ROW_REFERENCE_INDEX);
    const linkedSources = index.getAll(rowReferenceKey('media', mediaId), 1);
    unknownSources ??= index.getAll(UNKNOWN_MEDIA_REFERENCES, 1);
    const [linked, unknown] = await Promise.all([linkedSources, unknownSources]);
    return { linked: linked.length > 0, unknown: unknown.length > 0 };
  };
}

export function readImageSourceClaims(tx: DependencyReadTransaction, mediaId: string) {
  return createImageSourceClaimReader(tx)(mediaId);
}

/** Native locators select candidates; callers still admit each source in their own snapshot. */
async function matchingRows(
  lookup: IndexLookup,
  name: string,
  keys: readonly string[]
): Promise<unknown[]> {
  const result = new Map<string, unknown>();
  const batches = await Promise.all([...new Set(keys)].map((key) => lookup(name, key)));
  for (const batch of batches)
    for (const row of batch) {
      const key = isRecord(row) ? (row['id'] ?? row['aggregateId'] ?? row['jobId']) : undefined;
      result.set(typeof key === 'string' ? key : JSON.stringify(row), row);
    }
  return [...result.values()];
}

function targetKeys(media: MediaDependencyTarget, childIds: Iterable<string> = []): string[] {
  return [
    rowReferenceKey('media', media.id),
    ...(media.source.kind === 'recording'
      ? [rowReferenceKey('recording', media.source.recordingId)]
      : []),
    ...(media.source.kind === 'project-asset'
      ? [rowReferenceKey('project-asset', media.source.projectAssetId)]
      : []),
    ...[...(media.privateProjectAssetIds ?? [])].map((id) => rowReferenceKey('project-asset', id)),
    ...[...childIds].map((id) => rowReferenceKey('scenario-asset', id)),
  ];
}

function hasDisjointPhysicalPrimary(head: Record<string, unknown>, mediaId: string): boolean {
  const version = head['formatVersion'];
  // Only these physical formats preserve source identity even when materialization fails.
  if (
    version !== 2 &&
    version !== 3 &&
    version !== 4 &&
    version !== 5 &&
    version !== 6 &&
    version !== 7
  )
    return false;
  const aggregateId = head['aggregateId'];
  if (typeof aggregateId !== 'string' || !aggregateId) return false;
  const sourceId = head['sourceMediaId'] === undefined ? aggregateId : head['sourceMediaId'];
  return (
    typeof sourceId === 'string' &&
    sourceId.length > 0 &&
    sourceId.length <= 256 &&
    sourceId !== mediaId
  );
}

async function primaryHistoryEvidence(tx: DependencyReadTransaction): Promise<unknown[]> {
  const store = tx.objectStore('video_workspace_history');
  const index = store.index(ROW_REFERENCE_INDEX);
  if (!index.getAllKeys) return index.getAll(UNKNOWN_HISTORY_REFERENCES);
  const keys = await index.getAllKeys(UNKNOWN_HISTORY_REFERENCES);
  const ids = new Set<string>();
  const opaque: Promise<unknown>[] = [];
  for (const key of keys) {
    // The native key path is [aggregateId, ordinal]. Unrecognized identities keep full evidence.
    if (Array.isArray(key) && typeof key[0] === 'string') ids.add(key[0]);
    else opaque.push(store.get(key));
  }
  return [...[...ids].map((aggregateId) => ({ aggregateId })), ...(await Promise.all(opaque))];
}

/** Include unknown heads and orphan history rather than treating missing locators as absence. */
async function matchingReviews(
  keys: readonly string[],
  lookup: IndexLookup,
  readHead: (id: string) => Promise<unknown>,
  materialize: (id: string, head: unknown, shared: boolean) => Promise<unknown>,
  readHistoryEvidence: () => Promise<unknown[]>,
  primaryMediaId?: string
): Promise<unknown[]> {
  const [heads, sharedHeads, pendingHistory] = await Promise.all([
    matchingRows(lookup, 'video_workspaces', [...keys, UNKNOWN_HISTORY_REFERENCES]),
    lookup('video_workspaces', UNKNOWN_HISTORY_REFERENCES),
    readHistoryEvidence(),
  ]);
  const sharedIds = new Set<string>();
  for (const head of sharedHeads)
    if (isRecord(head) && typeof head['aggregateId'] === 'string')
      sharedIds.add(head['aggregateId']);
  const byId = new Map<string, unknown>();
  const opaque: unknown[] = [];
  for (const head of heads) {
    if (isRecord(head) && typeof head['aggregateId'] === 'string')
      byId.set(head['aggregateId'], head);
    else opaque.push(head);
  }
  for (const row of pendingHistory) {
    if (!isRecord(row) || typeof row['aggregateId'] !== 'string') {
      opaque.push({ historyEvidence: [row] });
      continue;
    }
    const id = row['aggregateId'];
    sharedIds.add(id);
    if (byId.has(id)) continue;
    const head = await readHead(id);
    // A surviving history row cannot establish the format or a single-source owner.
    if (head === undefined) opaque.push({ aggregateId: id, historyEvidence: [row] });
    else byId.set(id, head);
  }
  return [
    ...opaque,
    ...(await Promise.all(
      [...byId]
        .filter(
          ([, head]) =>
            primaryMediaId === undefined ||
            !isRecord(head) ||
            !hasDisjointPhysicalPrimary(head, primaryMediaId)
        )
        .map(([id, head]) => materialize(id, head, sharedIds.has(id)))
    )),
  ];
}

/** Reuse evidence only within this transaction while its dependency stores stay unchanged. */
export function createDeletionDependencyReader(
  tx: DependencyReadTransaction,
  options?: { scopeReviewHistoryToPrimary: true; reader?: RampFormat | undefined }
) {
  const unknownRows = new Map<string, Promise<unknown[]>>();
  const heads = new Map<string, Promise<unknown>>();
  const sharedReviews = new Map<string, Promise<unknown>>();
  let primaryHistory: Promise<unknown[]> | undefined;
  const lookup = lookupIndex(tx);
  const readIndex: IndexLookup = (store, key) =>
    key === UNKNOWN_MEDIA_REFERENCES || key === UNKNOWN_HISTORY_REFERENCES
      ? readOnce(unknownRows, `${store}:${key}`, () => lookup(store, key))
      : lookup(store, key);
  const readHead = (id: string) =>
    readOnce(heads, id, () => tx.objectStore('video_workspaces').get(id));
  const readPrimaryHistory = () => {
    primaryHistory ??= primaryHistoryEvidence(tx);
    return primaryHistory;
  };
  // Exact-only matches may contain large histories unique to one selected root.
  const materialize = (id: string, head: unknown, shared: boolean) =>
    shared
      ? readOnce(sharedReviews, id, () => materializeWorkspaceHead(tx, head, options?.reader))
      : materializeWorkspaceHead(tx, head, options?.reader);

  return async (root: MediaDependencyTarget, videoProjectAssetId?: string) => {
    const keysForRoot = [rowReferenceKey('media', root.id), UNKNOWN_MEDIA_REFERENCES];
    const [projectAssets, children] = await Promise.all([
      matchingRows(readIndex, 'project_assets', keysForRoot),
      matchingRows(readIndex, 'scenario_assets', keysForRoot),
    ]);
    const target = mediaDependencyTarget(root, projectAssets);
    const childIds = children
      .map(parseScenarioAssetEntry)
      .filter(
        (child): child is NonNullable<typeof child> =>
          child !== null && scenarioChildUsesMedia(child, target)
      )
      .map((child) => child.id);
    const keys = targetKeys(target, childIds);
    const videoKeys = [...keys, UNKNOWN_MEDIA_REFERENCES];
    if (videoProjectAssetId) videoKeys.push(rowReferenceKey('project-asset', videoProjectAssetId));
    const primaryOnly =
      options?.scopeReviewHistoryToPrimary && !reviewReferencesForMedia(target).size;
    const [videos, reviews] = await Promise.all([
      matchingRows(readIndex, 'video_projects', videoKeys),
      matchingReviews(
        keys,
        readIndex,
        readHead,
        materialize,
        primaryOnly
          ? readPrimaryHistory
          : () => readIndex('video_workspace_history', UNKNOWN_HISTORY_REFERENCES),
        primaryOnly ? target.id : undefined
      ),
    ]);
    return { target, projectAssets, children, videos, reviews };
  };
}

/** Resolve only this identity's private acquisitions, scenario aliases and retained consumers. */
export function readDeletionDependencyRows(
  tx: DependencyReadTransaction,
  root: MediaDependencyTarget
) {
  return createDeletionDependencyReader(tx)(root);
}

/** Detached export handoffs retain private sources even when no editor session is open. */
export function readDeletionExportInputRows(
  tx: DependencyReadTransaction,
  target: MediaDependencyTarget
): Promise<unknown[]> {
  return matchingRows(lookupIndex(tx), 'project_export_inputs', [
    ...targetKeys(target),
    UNKNOWN_MEDIA_REFERENCES,
  ]);
}

/** Select scenario origins and child consumers in the caller's mutation snapshot. */
export function readScenarioVideoDependencyRows(
  tx: DependencyReadTransaction,
  projectId: string,
  childIds: ReadonlySet<string>,
  removeProject: boolean
): Promise<unknown[]> {
  return matchingRows(lookupIndex(tx), 'video_projects', [
    ...(removeProject ? [rowReferenceKey('scenario-project', projectId)] : []),
    ...[...childIds].map((id) => rowReferenceKey('scenario-asset', id)),
    UNKNOWN_MEDIA_REFERENCES,
  ]);
}
