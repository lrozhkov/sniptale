import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  folderItemKey,
  parseFolderPlacement,
  type FolderItem,
  type FolderItemKind,
  type FolderNode,
  type FolderPlacement,
} from '../../../features/media-hub/folders/model';
import {
  IMAGE_WORKSPACES_STORE,
  LIBRARY_FOLDER_STATE_STORE,
  LIBRARY_PLACEMENTS_STORE,
  MEDIA_LIBRARY_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_PROJECTS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../infrastructure/indexed-db/core.stores';

export const ITEM_STORES = {
  'image-project': IMAGE_WORKSPACES_STORE,
  'video-review': VIDEO_WORKSPACES_STORE,
  media: MEDIA_LIBRARY_STORE,
  'video-project': VIDEO_PROJECTS_STORE,
  'scenario-project': SCENARIO_PROJECTS_STORE,
  'scenario-export': SCENARIO_EXPORTS_STORE,
} as const satisfies Record<FolderItemKind, string>;

const itemKinds = Object.freeze(Object.keys(ITEM_STORES) as FolderItemKind[]);

function folderItemKind(storeName: string) {
  return itemKinds.find((kind) => ITEM_STORES[kind] === storeName);
}

export function ownsFolderItem(name: string): boolean {
  return folderItemKind(name) !== undefined;
}

export type FolderMaterial = { operationId: string; artifact: string | null };
export type FolderEdit =
  | { type: 'folder'; id: string; value: FolderNode | null }
  | { type: 'placement'; item: FolderItem; value: FolderPlacement | null };

export function editKey(edit: FolderEdit): string {
  return edit.type === 'folder' ? 'folder:' + edit.id : 'item:' + folderItemKey(edit.item);
}

export function dirtyEntry(edit: FolderEdit, revision: string) {
  return { kind: 'dirty', key: 'dirty:' + editKey(edit), edit, revision, queuedAt: Date.now() };
}

export function revisionEntry() {
  return { kind: 'revision', key: 'revision', revision: crypto.randomUUID() };
}

interface Cursor {
  readonly value: unknown;
  continue(): Promise<Cursor | null>;
}

interface Store {
  get(key: IDBValidKey): Promise<unknown>;
  put?: ((value: unknown, key?: IDBValidKey) => Promise<IDBValidKey>) | undefined;
  delete?: ((key: IDBValidKey | IDBKeyRange) => Promise<void>) | undefined;
  openCursor(): Promise<Cursor | null>;
}

type Transaction = { objectStore(name: string): Store };

export function itemFromRow(kind: FolderItemKind, row: unknown): FolderItem | null {
  if (!isRecord(row)) return null;
  const id = row[kind === 'image-project' || kind === 'video-review' ? 'aggregateId' : 'id'];
  if (typeof id !== 'string') return null;
  if (kind !== 'scenario-export') return { kind, id };
  return typeof row['projectId'] === 'string' ? { kind, id, projectId: row['projectId'] } : null;
}

export function libraryItemStatus(kind: FolderItemKind, row: unknown) {
  if (!isRecord(row)) return 'absent';
  if (
    row['__sniptaleRetiredVideoProjectV1'] === true ||
    (kind === 'media' && row['savedIndependently'] === false) ||
    (kind === 'image-project' &&
      (typeof row['sourceMediaId'] !== 'string' || !row['sourceMediaId']))
  )
    return 'retired';
  const project = row['project'];
  if (kind === 'scenario-project' && isRecord(project) && project['purpose'] === 'step-template')
    return 'retired';
  const lifecycle =
    kind === 'scenario-export'
      ? row['trashState']
      : kind === 'video-review' && isRecord(project)
        ? project['lifecycle']
        : row['lifecycle'];
  if (isRecord(lifecycle)) {
    if (lifecycle['trashedAt'] !== undefined) return 'trash';
    if (lifecycle['storageClass'] === 'temporary') return 'temporary';
  }
  return 'active';
}

async function invalidate(tx: Transaction, item: FolderItem, remove: boolean) {
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  if (!state.put || !state.delete) throw new Error('Missing folder state writer.');
  const key = folderItemKey(item);
  const revision = revisionEntry();
  await state.delete('trash:' + key);
  await state.put(revision);
  if (!remove) return;
  const links = tx.objectStore(LIBRARY_PLACEMENTS_STORE);
  if (!links.delete) throw new Error('Missing placement writer.');
  const edit: FolderEdit = { type: 'placement', item, value: null };
  const conflict = 'conflict:' + editKey(edit);
  if ((await links.get(key)) === undefined && (await state.get(conflict)) === undefined) return;
  await links.delete(key);
  await state.delete(conflict);
  await state.put(dirtyEntry(edit, revision.revision));
}

async function removeChildren(tx: Transaction, parentId: string): Promise<void> {
  const placements = tx.objectStore(LIBRARY_PLACEMENTS_STORE);
  let cursor = await placements.openCursor();
  while (cursor) {
    const row = parseFolderPlacement(cursor.value);
    if (!row) throw new Error('Invalid placement record.');
    if (row.item.projectId === parentId) await invalidate(tx, row.item, true);
    cursor = await cursor.continue();
  }
}

async function written(tx: Transaction, kind: FolderItemKind, row: unknown) {
  const item = itemFromRow(kind, row);
  if (!item) return;
  const status = libraryItemStatus(kind, row);
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const key = 'trash:' + folderItemKey(item);
  if (status === 'trash') {
    if (!state.put) throw new Error('Missing folder state writer.');
    await state.put({ key, kind: 'trash' });
    await state.put(revisionEntry());
  } else if (status === 'retired' || status === 'temporary') {
    // A hidden dependency can be updated repeatedly. Only a previous placement is relevant.
    const link = await tx.objectStore(LIBRARY_PLACEMENTS_STORE).get(folderItemKey(item));
    if (link !== undefined) await invalidate(tx, item, true);
  } else if ((await state.get(key)) !== undefined) {
    await invalidate(tx, item, false);
  }
}

async function removed(tx: Transaction, kind: FolderItemKind, source: Store, key: unknown) {
  if (typeof key === 'string') {
    // A native delete of a missing row must leave a remote-only card in its folder.
    const existing = await source.get(key);
    if (existing === undefined) return;
    const item = kind === 'scenario-export' ? itemFromRow(kind, existing) : { kind, id: key };
    if (!item) return;
    await invalidate(tx, item, true);
    if (kind === 'scenario-project') await removeChildren(tx, key);
    return;
  }
  // Range deletion and clear apply to the existing owner rows, including unplaced parents.
  let cursor = await source.openCursor();
  while (cursor) {
    const item = itemFromRow(kind, cursor.value);
    if (item && (key === undefined || (key instanceof IDBKeyRange && key.includes(item.id)))) {
      await invalidate(tx, item, true);
      if (kind === 'scenario-project') await removeChildren(tx, item.id);
    }
    cursor = await cursor.continue();
  }
}

/** The projection adapter serializes these operations inside its existing native transaction. */
export function withFolderLifetime<T extends Store>(tx: Transaction, name: string, store: T): T {
  const kind = folderItemKind(name);
  if (!kind) return store;
  return new Proxy(store, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      if (key === 'delete' || key === 'clear')
        return async (...args: unknown[]) => {
          await removed(tx, kind, target, args[0]);
          await Reflect.apply(member, target, args);
        };
      if (key === 'put' || key === 'add')
        return async (...args: unknown[]) => {
          const id: unknown = await Reflect.apply(member, target, args);
          await written(tx, kind, args[0]);
          return id;
        };
      const bound: unknown = member.bind(target);
      return bound;
    },
  });
}
