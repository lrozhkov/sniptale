import type { IDBPTransaction } from 'idb';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  FolderError,
  emptyFolderSnapshot,
  folderItemKey,
  folderNameKey,
  indexFolders,
  parseFolderSnapshot,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  LIBRARY_FOLDERS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
  LIBRARY_PLACEMENTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  dirtyEntry,
  editKey,
  revisionEntry,
  type FolderEdit,
  type FolderMaterial,
} from './lifecycle';

export const FOLDER_STORES = [
  LIBRARY_FOLDERS_STORE,
  LIBRARY_PLACEMENTS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
] as const;

export type FolderTransaction =
  | IDBPTransaction<unknown, string[], 'readonly'>
  | IndexedDbWriteTransaction;

export async function readFolderSnapshot(tx: FolderTransaction): Promise<FolderSnapshot> {
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const rows: [unknown, unknown[], unknown[], unknown[], number, unknown] = await Promise.all([
    state.get('revision'),
    tx.objectStore(LIBRARY_FOLDERS_STORE).getAll(),
    tx.objectStore(LIBRARY_PLACEMENTS_STORE).getAll(),
    state.index('kind').getAll('conflict'),
    state.index('kind').count('dirty'),
    state.get('incomplete'),
  ]);
  const [stamp, folders, placements, conflicts, pending, incomplete] = rows;
  if (stamp === undefined && (folders.length || placements.length || conflicts.length || pending))
    throw new FolderError('unavailable');
  const snapshot = parseFolderSnapshot({
    revision:
      stamp === undefined ? emptyFolderSnapshot().revision : isRecord(stamp) && stamp['revision'],
    folders,
    placements,
    conflicts: conflicts.map((row: unknown) => isRecord(row) && row['conflict']),
    pending,
    incomplete: incomplete !== undefined,
  });
  if (!snapshot) throw new FolderError('unavailable');
  return snapshot;
}

function changes(before: FolderSnapshot, after: FolderSnapshot): FolderEdit[] {
  const nodes = new Map(before.folders.map((node) => [node.id, node]));
  const links = new Map(before.placements.map((row) => [folderItemKey(row.item), row]));
  const edits: FolderEdit[] = [];
  for (const value of after.folders) {
    const old = nodes.get(value.id);
    nodes.delete(value.id);
    if (
      old?.revision !== value.revision ||
      old.parentId !== value.parentId ||
      old.name !== value.name
    )
      edits.push({ type: 'folder', id: value.id, value });
  }
  for (const id of nodes.keys()) edits.push({ type: 'folder', id, value: null });
  for (const value of after.placements) {
    const key = folderItemKey(value.item);
    const old = links.get(key);
    links.delete(key);
    if (old?.revision !== value.revision || old.folderId !== value.folderId)
      edits.push({ type: 'placement', item: value.item, value });
  }
  for (const { item } of links.values()) edits.push({ type: 'placement', item, value: null });
  return edits;
}

/** Source publication and restore can use the same transaction. The caller owns commit and notification. */
export async function writeFolderChanges(
  tx: IndexedDbWriteTransaction,
  before: FolderSnapshot,
  after: FolderSnapshot,
  source: 'local' | 'incoming' = 'local',
  anchors: ReadonlyMap<string, FolderMaterial> = new Map()
): Promise<FolderSnapshot> {
  indexFolders(after);
  if (!parseFolderSnapshot(after)) throw new FolderError('invalid');
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const folders = tx.objectStore(LIBRARY_FOLDERS_STORE);
  const links = tx.objectStore(LIBRARY_PLACEMENTS_STORE);
  const edits = changes(before, after);
  const resolved = before.conflicts.filter(
    (entry) => !after.conflicts.some((row) => row.key === entry.key)
  );
  if (source === 'local') {
    // Deleting an already invisible conflicting node must still acknowledge all competing heads.
    for (const row of resolved) {
      if (edits.some((edit) => editKey(edit) === row.key)) continue;
      if (row.folder) edits.push({ type: 'folder', id: row.folder.id, value: null });
      if (row.item) edits.push({ type: 'placement', item: row.item, value: null });
    }
  }
  if (
    !edits.length &&
    !resolved.length &&
    JSON.stringify(before.conflicts) === JSON.stringify(after.conflicts)
  )
    return readFolderSnapshot(tx);
  const revision = revisionEntry();
  // Release all previous unique sibling keys before renaming, swapping or lifting children.
  for (const edit of edits) if (edit.type === 'folder') await folders.delete(edit.id);
  for (const edit of edits) {
    let anchor: unknown;
    if (edit.type === 'folder') {
      if (!edit.value)
        await state.put({ key: 'retired-folder:' + edit.id, kind: 'retired-folder' });
      if (edit.value) {
        const { tree, parentId, name } = edit.value;
        await folders.put({
          ...edit.value,
          nameKey: folderNameKey(tree, parentId, name),
          parentKey: JSON.stringify([tree, parentId]),
        });
      }
    } else {
      const key = folderItemKey(edit.item);
      if (edit.value) {
        anchor = anchors.get(key);
        if (!anchor && source === 'local') {
          // Lifting children after folder deletion preserves the exact remote lifetime.
          const prior: unknown = await links.get(key);
          if (isRecord(prior)) anchor = prior['anchor'];
        }
        await links.put({ key, ...edit.value, ...(anchor ? { anchor } : {}) });
      } else await links.delete(key);
    }
    if (source === 'local') {
      const row = dirtyEntry(edit, revision.revision);
      const prior: unknown = await state.get(row.key);
      if (
        isRecord(prior) &&
        typeof prior['queuedAt'] === 'number' &&
        Number.isSafeInteger(prior['queuedAt'])
      )
        row.queuedAt = prior['queuedAt'];
      await state.put(anchor ? { ...row, anchor } : row);
    }
  }
  for (const entry of resolved) await state.delete('conflict:' + entry.key);
  for (const conflict of after.conflicts)
    await state.put({ key: 'conflict:' + conflict.key, kind: 'conflict', conflict });
  await state.put(revision);
  return readFolderSnapshot(tx);
}
