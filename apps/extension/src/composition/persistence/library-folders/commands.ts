import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import {
  FolderError,
  folderItemKey,
  folderTree,
  normalizeFolderName,
  parseFolderCommand,
  parseFolderItem,
  type FolderCommand,
  type FolderItem,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import {
  initDB,
  LIBRARY_FOLDER_STATE_STORE,
  SYNC_CONNECTION_STORE,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  abortIndexedDbMutation,
  readUntilIndexedDbTransactionEnds,
} from '../infrastructure/indexed-db/transaction';
import { assertFolderTargets, BINDING_STORES, type FolderCatalogEvidence } from './binding';
import { FOLDER_STORES, readFolderSnapshot, writeFolderChanges } from './store';

export async function readLibraryFolders(): Promise<FolderSnapshot> {
  const db = await initDB();
  const tx = db.transaction([...FOLDER_STORES, SYNC_CONNECTION_STORE], 'readonly');
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    const snapshot = await readFolderSnapshot(tx);
    const attached = await tx.objectStore(SYNC_CONNECTION_STORE).getKey('connection');
    return attached === undefined ? { ...snapshot, pending: 0 } : snapshot;
  });
}

function modeKey(surface: string) {
  if (!/^[a-zA-Z0-9._:-]{1,96}$/u.test(surface)) throw new FolderError('invalid');
  return 'mode:' + surface;
}

export async function readFolderMode(surface: string): Promise<boolean> {
  const db = await initDB();
  const value: unknown = await db.get(LIBRARY_FOLDER_STATE_STORE, modeKey(surface));
  return isRecord(value) && value['enabled'] === true;
}

export async function saveFolderMode(surface: string, folders: boolean): Promise<void> {
  const key = modeKey(surface);
  await runWithIndexedDbMutation(async (db) => {
    await db.put(LIBRARY_FOLDER_STATE_STORE, { key, kind: 'mode', enabled: folders });
  });
}

function place(
  snapshot: FolderSnapshot,
  items: FolderItem[],
  folderId: string | null,
  revision: string
) {
  const keys = new Set(items.map(folderItemKey));
  const tree = folderTree(items[0]!.kind);
  if (
    items.some((item) => folderTree(item.kind) !== tree) ||
    snapshot.conflicts.some((conflict) => conflict.item && keys.has(folderItemKey(conflict.item)))
  )
    throw new FolderError('invalid');
  snapshot.placements = snapshot.placements.filter((row) => !keys.has(folderItemKey(row.item)));
  for (const item of items) snapshot.placements.push({ item, folderId, revision });
}

function lift(snapshot: FolderSnapshot, id: string, parentId: string | null, revision: string) {
  snapshot.folders = snapshot.folders
    .filter((node) => node.id !== id)
    .map((node) => (node.parentId === id ? { ...node, parentId, revision } : node));
  snapshot.placements = snapshot.placements.map((row) =>
    row.folderId === id ? { ...row, folderId: parentId, revision } : row
  );
}

function resolve(snapshot: FolderSnapshot, command: Extract<FolderCommand, { type: 'resolve' }>) {
  const conflict = snapshot.conflicts.find((row) => row.key === command.key);
  const choice = conflict?.choices.find((candidate) => candidate.version === command.version);
  if (!conflict || !choice) throw new FolderError('stale');
  snapshot.conflicts = snapshot.conflicts.filter((row) => row !== conflict);
  const revision = command.commandId;
  if (conflict.item) {
    place(snapshot, [conflict.item], choice.deleted ? null : command.folderId, revision);
  } else if (conflict.folder) {
    const { id } = conflict.folder;
    if (choice.deleted) {
      const current = snapshot.folders.find((node) => node.id === id);
      lift(snapshot, id, current?.parentId ?? null, revision);
    } else {
      snapshot.folders = snapshot.folders.filter((node) => node.id !== id);
      snapshot.folders.push({
        ...conflict.folder,
        name: command.name ?? choice.name ?? conflict.folder.name,
        parentId: command.folderId,
        revision,
      });
    }
  }
}

function apply(snapshot: FolderSnapshot, command: FolderCommand): FolderSnapshot {
  const revision = command.commandId;
  const after = { ...snapshot, folders: [...snapshot.folders] };
  if (command.type === 'resolve') {
    resolve(after, command);
  } else if (command.type === 'place') {
    place(
      after,
      command.items.map((row) => parseFolderItem(row)!),
      command.folderId,
      revision
    );
  } else if (command.type === 'create') {
    const { id, tree, parentId, name } = command;
    after.folders.push({ id, tree, parentId, name, revision });
  } else {
    const index = after.folders.findIndex((node) => node.id === command.id);
    const current = after.folders[index];
    if (!current || snapshot.conflicts.some((entry) => entry.folder?.id === command.id))
      throw new FolderError('stale');
    if (command.type === 'delete') lift(after, current.id, current.parentId, revision);
    else if (command.type === 'rename')
      after.folders[index] = { ...current, name: command.name, revision };
    else after.folders[index] = { ...current, parentId: command.parentId, revision };
  }
  return after;
}

export async function applyFolderCommand(
  input: FolderCommand,
  catalog?: FolderCatalogEvidence
): Promise<FolderSnapshot> {
  const command = parseFolderCommand(
    'name' in input && input.name !== undefined
      ? { ...input, name: normalizeFolderName(input.name) }
      : input
  );
  if (!command) throw new FolderError('invalid');
  const digest = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(command))));
  const { snapshot, changed } = await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...FOLDER_STORES, ...BINDING_STORES], 'readwrite');
    try {
      const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
      const key = 'command:' + command.commandId;
      const receipt: unknown = await state.get(key);
      const before = await readFolderSnapshot(tx);
      let result = before;
      if (receipt !== undefined) {
        if (!isRecord(receipt) || receipt['digest'] !== digest) throw new FolderError('stale');
      } else {
        if (before.revision !== command.expectedRevision) throw new FolderError('stale');
        if (command.type === 'create' && (await state.get('retired-folder:' + command.id)))
          throw new FolderError('stale');
        if (command.type === 'place') await assertFolderTargets(tx, command.items, catalog);
        result = await writeFolderChanges(
          tx,
          before,
          apply(before, command),
          'local',
          catalog?.materials
        );
        await state.put({ key, kind: 'command', digest });
      }
      const attached = await tx.objectStore(SYNC_CONNECTION_STORE).getKey('connection');
      await tx.done;
      return {
        snapshot: attached === undefined ? { ...result, pending: 0 } : result,
        changed: receipt === undefined,
      };
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
  if (changed) publishMediaHubLibraryChanged('update', []);
  return snapshot;
}
