import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  ROW_REFERENCE_INDEX,
  UNKNOWN_HISTORY_REFERENCES,
  UNKNOWN_MEDIA_REFERENCES,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';
import { materializeWorkspaceHead } from '../review-workspaces/storage';
import {
  mediaDependencyTarget,
  scenarioChildUsesMedia,
  type MediaDependencyTarget,
} from './dependencies';
import { parseScenarioAssetEntry } from '../scenario/read-guards';
import { IMAGE_WORKSPACES_STORE } from '../infrastructure/indexed-db/core.stores';

interface DependencyReadTransaction {
  objectStore(name: string): {
    get(key: IDBValidKey): Promise<unknown>;
    index(name: string): { getAll(key: IDBValidKey, count?: number): Promise<unknown[]> };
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

/** Include unknown heads and orphan history rather than treating missing locators as absence. */
async function matchingReviews(
  keys: readonly string[],
  lookup: IndexLookup,
  readHead: (id: string) => Promise<unknown>,
  materialize: (id: string, head: unknown, shared: boolean) => Promise<unknown>
): Promise<unknown[]> {
  const [heads, sharedHeads, pendingHistory] = await Promise.all([
    matchingRows(lookup, 'video_workspaces', [...keys, UNKNOWN_HISTORY_REFERENCES]),
    lookup('video_workspaces', UNKNOWN_HISTORY_REFERENCES),
    lookup('video_workspace_history', UNKNOWN_HISTORY_REFERENCES),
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
    if (head === undefined)
      opaque.push({ aggregateId: id, formatVersion: 2, historyEvidence: [row] });
    else byId.set(id, head);
  }
  return [
    ...opaque,
    ...(await Promise.all([...byId].map(([id, head]) => materialize(id, head, sharedIds.has(id))))),
  ];
}

/** Reuse evidence only within this transaction while its dependency stores stay unchanged. */
export function createDeletionDependencyReader(tx: DependencyReadTransaction) {
  const unknownRows = new Map<string, Promise<unknown[]>>();
  const heads = new Map<string, Promise<unknown>>();
  const sharedReviews = new Map<string, Promise<unknown>>();
  const lookup = lookupIndex(tx);
  const readIndex: IndexLookup = (store, key) =>
    key === UNKNOWN_MEDIA_REFERENCES || key === UNKNOWN_HISTORY_REFERENCES
      ? readOnce(unknownRows, `${store}:${key}`, () => lookup(store, key))
      : lookup(store, key);
  const readHead = (id: string) =>
    readOnce(heads, id, () => tx.objectStore('video_workspaces').get(id));
  // Exact-only matches may contain large histories unique to one selected root.
  const materialize = (id: string, head: unknown, shared: boolean) =>
    shared
      ? readOnce(sharedReviews, id, () => materializeWorkspaceHead(tx, head))
      : materializeWorkspaceHead(tx, head);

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
    const [videos, reviews] = await Promise.all([
      matchingRows(readIndex, 'video_projects', videoKeys),
      matchingReviews(keys, readIndex, readHead, materialize),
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
