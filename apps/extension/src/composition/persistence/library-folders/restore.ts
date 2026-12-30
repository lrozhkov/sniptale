import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import {
  FolderError,
  MAX_FOLDER_NAME_LENGTH,
  MAX_PLACEMENTS,
  emptyFolderSnapshot,
  folderItemKey,
  folderNameKey,
  folderTree,
  indexFolders,
  isFolderId,
  parseFolderNode,
  parseFolderPlacement,
  type FolderItem,
  type FolderNode,
  type FolderPlacement,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import type { ArchiveRestoreSession } from '../assets/contracts';
import { parseArchiveRestoreSession } from '../assets/guards';
import { mergeArchiveRestoreChildIdMap } from '../assets/restore-child-ids';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  ASSET_OPERATIONS_STORE,
  LIBRARY_FOLDERS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
  LIBRARY_PLACEMENTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import {
  dirtyEntry,
  editKey,
  ITEM_STORES,
  itemFromRow,
  libraryItemStatus,
  revisionEntry,
} from './lifecycle';
import { FOLDER_STORES, readFolderSnapshot, writeFolderChanges } from './store';

type PortableFolder = Omit<FolderNode, 'revision'>;
type PortablePlacement = Omit<FolderPlacement, 'revision'>;
export type RestoredFolderItem = { source: FolderItem; target: FolderItem };
type RestoreSection = {
  scope: 'all' | 'selected';
  folders: PortableFolder[];
  placements: PortablePlacement[];
};

/** Source item keys and folder IDs stay local to the inspected archive session. */
export interface ArchiveFolderRestore {
  scope: RestoreSection['scope'];
  destinations: ReadonlyMap<string, string | null>;
  parents: ReadonlyMap<string, string | null>;
  identities: Readonly<Record<string, string>>;
}

const folderKey = (id: string) => 'library-folder:' + id;
const previousKey = (key: string) => 'library-placement:' + key;

function uniqueName(node: PortableFolder, parentId: string | null, names: Set<string>) {
  let name = node.name;
  let n = 1;
  while (names.has(folderNameKey(node.tree, parentId, name))) {
    const suffix = ` (${++n})`;
    name =
      Array.from(node.name)
        .slice(0, MAX_FOLDER_NAME_LENGTH - suffix.length)
        .join('') + suffix;
  }
  names.add(folderNameKey(node.tree, parentId, name));
  return name;
}

async function prepareTree(
  tx: IndexedDbWriteTransaction,
  before: FolderSnapshot,
  section: RestoreSection,
  duplicate: boolean
) {
  const tree = indexFolders({
    ...emptyFolderSnapshot(),
    folders: section.folders.map((node) => ({ ...node, revision: 'archive' })),
  });
  const existing = indexFolders(before);
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const conflicts = new Set(before.conflicts.map(({ key }) => key));
  const names = new Set(
    before.folders.map((row) => folderNameKey(row.tree, row.parentId, row.name))
  );
  const mapped = new Map<string, string>();
  const folders = [...before.folders];
  for (const leaf of section.folders) {
    for (const node of tree.path(leaf.id)) {
      if (mapped.has(node.id)) continue;
      const parentId = node.parentId === null ? null : mapped.get(node.parentId);
      if (parentId === undefined) throw new FolderError('invalid');
      const current = existing.byId.get(node.id);
      const conflicted = conflicts.has('folder:' + node.id);
      if (
        !duplicate &&
        !conflicted &&
        current &&
        current.tree === node.tree &&
        current.parentId === parentId &&
        current.name === node.name
      ) {
        mapped.set(node.id, current.id);
        continue;
      }
      const canReuseId =
        !duplicate &&
        !current &&
        !conflicted &&
        (await state.getKey('retired-folder:' + node.id)) === undefined;
      const id = canReuseId ? node.id : crypto.randomUUID();
      const name = uniqueName(node, parentId, names);
      folders.push({ id, name, tree: node.tree, parentId, revision: crypto.randomUUID() });
      mapped.set(node.id, id);
    }
  }
  return { folders, mapped };
}

/** One native transaction creates even an empty subtree and its resumable identity map. */
export async function restoreArchiveFolders(
  expected: ArchiveRestoreSession,
  section: RestoreSection,
  members: ReadonlySet<string>
): Promise<ArchiveFolderRestore> {
  const { identities, changed } = await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...FOLDER_STORES, ASSET_OPERATIONS_STORE], 'readwrite');
    try {
      const sessions = tx.objectStore(ASSET_OPERATIONS_STORE);
      const session = parseArchiveRestoreSession(await sessions.get(expected.operationId));
      if (
        !session ||
        session.operationId !== expected.operationId ||
        session.archiveFingerprint !== expected.archiveFingerprint ||
        session.strategy !== expected.strategy ||
        session.status !== 'pending' ||
        session.currentRoot !== null
      )
        throw new FolderError('stale');
      const before = await readFolderSnapshot(tx);
      if (before.incomplete) throw new FolderError('unavailable');
      const ids = section.folders.map((node) => session.childIdMap[folderKey(node.id)]);
      if (ids.some((id) => id !== undefined)) {
        if (!ids.every(isFolderId) || new Set(ids).size !== ids.length)
          throw new FolderError('invalid');
        await tx.done;
        return { identities: session.childIdMap, changed: false };
      }
      if (session.committedRoots.length) throw new FolderError('stale');
      const { folders, mapped } = await prepareTree(
        tx,
        before,
        section,
        session.strategy === 'duplicate'
      );
      const additions = Object.fromEntries(
        [...mapped].map(([id, target]) => [folderKey(id), target])
      );
      if (session.strategy === 'replace') {
        for (const placement of before.placements) {
          const key = folderItemKey(placement.item);
          if (members.has(key)) additions[previousKey(key)] = placement.revision;
        }
      }
      const identities = mergeArchiveRestoreChildIdMap(session.childIdMap, additions);
      const changed = folders.length !== before.folders.length;
      if (changed) await writeFolderChanges(tx, before, { ...before, folders });
      await sessions.put({ ...session, childIdMap: identities, updatedAt: Date.now() });
      await tx.done;
      return { identities, changed };
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
  if (changed) publishMediaHubLibraryChanged('update', []);
  return {
    scope: section.scope,
    destinations: new Map(
      section.placements.map(({ item, folderId }) => [folderItemKey(item), folderId])
    ),
    parents: new Map(section.folders.map(({ id, parentId }) => [id, parentId])),
    identities,
  };
}

async function resolveDestination(
  tx: IndexedDbWriteTransaction,
  restore: ArchiveFolderRestore,
  item: FolderItem,
  folderId: string | null
) {
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  let id = folderId;
  while (id !== null) {
    const mapped = restore.identities[folderKey(id)];
    if (!mapped) throw new FolderError('invalid');
    if ((await state.get('conflict:folder:' + mapped)) !== undefined)
      throw new FolderError('stale');
    const raw: unknown = await tx.objectStore(LIBRARY_FOLDERS_STORE).get(mapped);
    if (raw !== undefined) {
      const node = parseFolderNode(raw);
      if (!node || node.id !== mapped || node.tree !== folderTree(item.kind))
        throw new FolderError('invalid');
      return node.id;
    }
    // A folder deleted during a pause stays deleted. Use the nearest surviving parent.
    id = restore.parents.get(id) ?? null;
  }
  return null;
}

/** Capture replaced locations before the lifecycle owner retires the previous instance. */
export async function prepareArchivePlacements(
  tx: IndexedDbWriteTransaction,
  strategy: ArchiveRestoreSession['strategy'],
  restore: ArchiveFolderRestore | undefined,
  items: readonly RestoredFolderItem[]
): Promise<PortablePlacement[]> {
  if (!restore && strategy !== 'replace') return [];
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  if (restore && (await state.get('incomplete')) !== undefined)
    throw new FolderError('unavailable');
  const planned: PortablePlacement[] = [];
  for (const { source, target } of items) {
    const key = folderItemKey(target);
    const sourceKey = folderItemKey(source);
    const raw: unknown = await tx.objectStore(LIBRARY_PLACEMENTS_STORE).get(key);
    const current = parseFolderPlacement(raw);
    if (raw !== undefined && (!current || folderItemKey(current.item) !== key))
      throw new FolderError('invalid');
    if ((await state.get('conflict:item:' + key)) !== undefined) throw new FolderError('stale');
    const prior = restore?.identities[previousKey(key)];
    const preserve =
      !restore ||
      (restore.scope === 'selected' && !restore.destinations.has(sourceKey)) ||
      (strategy === 'replace' && prior !== current?.revision);
    if (preserve) {
      if (current) planned.push({ item: target, folderId: current.folderId });
      continue;
    }
    const folderId = await resolveDestination(
      tx,
      restore,
      target,
      restore.destinations.get(sourceKey) ?? null
    );
    if (folderId !== null || current) planned.push({ item: target, folderId });
  }
  return planned;
}

/** Place only records actually published in the same transaction as the root checkpoint. */
export async function publishArchivePlacements(
  tx: IndexedDbWriteTransaction,
  placements: readonly PortablePlacement[]
): Promise<void> {
  if (!placements.length) return;
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const links = tx.objectStore(LIBRARY_PLACEMENTS_STORE);
  const stamp = revisionEntry();
  for (const { item, folderId } of placements) {
    const key = folderItemKey(item);
    const row: unknown = await tx.objectStore(ITEM_STORES[item.kind]).get(item.id);
    const actual = itemFromRow(item.kind, row);
    const status = libraryItemStatus(item.kind, row);
    if (!actual || folderItemKey(actual) !== key || (status !== 'active' && status !== 'trash'))
      throw new FolderError('stale');
    const value = { item, folderId, revision: stamp.revision };
    const edit = { type: 'placement' as const, item, value };
    if ((await state.get('conflict:' + editKey(edit))) !== undefined)
      throw new FolderError('stale');
    if (folderId !== null) {
      const node = parseFolderNode(await tx.objectStore(LIBRARY_FOLDERS_STORE).get(folderId));
      if (!node || node.id !== folderId || node.tree !== folderTree(item.kind))
        throw new FolderError('stale');
    }
    await links.put({ key, ...value });
    await state.put(dirtyEntry(edit, stamp.revision));
  }
  if ((await links.count()) > MAX_PLACEMENTS) throw new FolderError('limit');
  await state.put(stamp);
}
