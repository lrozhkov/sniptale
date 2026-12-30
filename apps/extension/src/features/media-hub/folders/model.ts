import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

export type FolderTree = 'files' | 'projects';
const kinds = [
  'media',
  'scenario-export',
  'video-project',
  'image-project',
  'scenario-project',
  'video-review',
] as const;
export type FolderItemKind = (typeof kinds)[number];
export type FolderItem = { kind: FolderItemKind; id: string; projectId?: string };
export type FolderTarget = FolderItem & {
  remote?: {
    rootKind: Exclude<FolderItemKind, 'scenario-export'>;
    rootId: string;
    operationId: string;
    sourceDigest: string;
  };
};
export type FolderNode = {
  id: string;
  tree: FolderTree;
  parentId: string | null;
  name: string;
  revision: string;
};
export type FolderPlacement = { item: FolderItem; folderId: string | null; revision: string };
export type FolderConflict = {
  key: string;
  tree: FolderTree;
  item?: FolderItem;
  folder?: FolderNode;
  choices: { version: string; folderId: string | null; name?: string; deleted?: true }[];
};
export type FolderSnapshot = {
  revision: string;
  folders: FolderNode[];
  placements: FolderPlacement[];
  conflicts: FolderConflict[];
  pending: number;
  incomplete: boolean;
};
export type FolderCommand = { expectedRevision: string; commandId: string } & (
  | { type: 'create'; id: string; tree: FolderTree; parentId: string | null; name: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'move-folder'; id: string; parentId: string | null }
  | { type: 'delete'; id: string }
  | { type: 'place'; items: FolderTarget[]; folderId: string | null }
  | { type: 'resolve'; key: string; version: string; folderId: string | null; name?: string }
);
export type FolderIndex = {
  byId: Map<string, FolderNode>;
  children(tree: FolderTree, parentId: string | null): FolderNode[];
  path(id: string | null): FolderNode[];
  location(item: FolderItem): string | null;
  contains(ancestor: string | null, id: string | null): boolean;
};

export const MAX_FOLDER_COUNT = 10_000;
export const MAX_PLACEMENTS = 100_000;
export const MAX_FOLDER_DEPTH = 32;
export const MAX_FOLDER_NAME_LENGTH = 128;

export class FolderError extends Error {
  constructor(
    readonly code:
      | 'invalid-name'
      | 'duplicate'
      | 'cycle'
      | 'invalid'
      | 'stale'
      | 'unavailable'
      | 'limit'
  ) {
    super(code);
    this.name = 'FolderError';
  }
}

export function emptyFolderSnapshot(): FolderSnapshot {
  return {
    revision: 'initial',
    folders: [],
    placements: [],
    conflicts: [],
    pending: 0,
    incomplete: false,
  };
}

export function folderTree(kind: FolderItemKind): FolderTree {
  return kind === 'media' || kind === 'scenario-export' ? 'files' : 'projects';
}

export function folderItemKey(item: FolderItem): string {
  return JSON.stringify([item.kind, item.id, item.projectId ?? null]);
}

export function normalizeFolderName(name: string): string {
  if (
    typeof name !== 'string' ||
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(name)
  )
    throw new FolderError('invalid-name');
  const visible = name.normalize('NFC').trim();
  const normalized = visible.normalize('NFKC').trim();
  if (!normalized || normalized === '.' || normalized === '..' || /[/\\]/u.test(normalized))
    throw new FolderError('invalid-name');
  if (Array.from(visible).length > MAX_FOLDER_NAME_LENGTH) throw new FolderError('limit');
  return visible;
}

export function folderNameKey(tree: FolderTree, parentId: string | null, name: string): string {
  const canonical = normalizeFolderName(name).normalize('NFKC').toLowerCase();
  return JSON.stringify([tree, parentId, canonical]);
}

export function isFolderId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 512 && !!id.trim() && !/[\p{Cc}\p{Cs}]/u.test(id);
}

function parent(value: unknown): value is string | null {
  return value === null || isFolderId(value);
}

function tree(value: unknown): value is FolderTree {
  return value === 'files' || value === 'projects';
}

function validName(value: unknown): value is string {
  try {
    return typeof value === 'string' && normalizeFolderName(value) === value;
  } catch {
    return false;
  }
}

export function parseFolderItem(value: unknown): FolderItem | null {
  if (!isRecord(value) || !isFolderId(value['id'])) return null;
  const kind = kinds.find((candidate) => value['kind'] === candidate);
  if (!kind) return null;
  const projectId = value['projectId'];
  if (kind === 'scenario-export')
    return isFolderId(projectId) ? { kind, id: value['id'], projectId } : null;
  return projectId === undefined ? { kind, id: value['id'] } : null;
}

function parseTarget(value: unknown): FolderTarget | null {
  const item = parseFolderItem(value);
  if (!item || !isRecord(value)) return null;
  const remote = value['remote'];
  if (remote === undefined) return item;
  const rootKind = item.kind === 'scenario-export' ? 'scenario-project' : item.kind;
  const rootId = item.projectId ?? item.id;
  if (
    !isRecord(remote) ||
    remote['rootKind'] !== rootKind ||
    remote['rootId'] !== rootId ||
    !isFolderId(remote['operationId']) ||
    !isFolderId(remote['sourceDigest'])
  )
    return null;
  return {
    ...item,
    remote: {
      rootKind,
      rootId,
      operationId: remote['operationId'],
      sourceDigest: remote['sourceDigest'],
    },
  };
}

export function parseFolderCommand(value: unknown): FolderCommand | null {
  if (!isRecord(value)) return null;
  const {
    expectedRevision,
    commandId,
    type,
    id,
    tree: branch,
    parentId,
    name,
    key,
    version,
    folderId,
  } = value;
  if (!isFolderId(expectedRevision) || !isFolderId(commandId)) return null;
  const base = { expectedRevision, commandId };
  if (type === 'place') {
    const raw = value['items'];
    if (!parent(folderId) || !Array.isArray(raw) || !raw.length || raw.length > MAX_PLACEMENTS)
      return null;
    const items: FolderTarget[] = [];
    const seen = new Set<string>();
    for (const candidate of raw) {
      const item = parseTarget(candidate);
      if (!item || seen.has(folderItemKey(item))) return null;
      seen.add(folderItemKey(item));
      items.push(item);
    }
    return { ...base, type, folderId, items };
  }
  if (type === 'resolve') {
    if (
      typeof key !== 'string' ||
      !key ||
      key.length > 4096 ||
      !parent(folderId) ||
      !isFolderId(version) ||
      (name !== undefined && !validName(name))
    )
      return null;
    return { ...base, type, key, version, folderId, ...(name === undefined ? {} : { name }) };
  }
  if (!isFolderId(id)) return null;
  if (type === 'create' && tree(branch) && parent(parentId) && validName(name))
    return { ...base, type, id, tree: branch, parentId, name };
  if (type === 'rename' && validName(name)) return { ...base, type, id, name };
  if (type === 'move-folder' && parent(parentId)) return { ...base, type, id, parentId };
  return type === 'delete' ? { ...base, type, id } : null;
}

export function parseFolderNode(value: unknown): FolderNode | null {
  if (!isRecord(value)) return null;
  const { id, tree: branch, name, parentId, revision } = value;
  if (
    !isFolderId(id) ||
    !tree(branch) ||
    !validName(name) ||
    !parent(parentId) ||
    !isFolderId(revision)
  )
    return null;
  return { id, tree: branch, name, parentId, revision };
}

export function parseFolderPlacement(value: unknown): FolderPlacement | null {
  if (!isRecord(value)) return null;
  const { folderId, revision } = value;
  const item = parseFolderItem(value['item']);
  return item && parent(folderId) && isFolderId(revision) ? { item, folderId, revision } : null;
}

export function parseFolderConflict(value: unknown): FolderConflict | null {
  if (!isRecord(value)) return null;
  const { key, tree: branch, choices: raw } = value;
  if (
    typeof key !== 'string' ||
    !key ||
    key.length > 4096 ||
    !tree(branch) ||
    !Array.isArray(raw) ||
    !raw.length ||
    raw.length > MAX_FOLDER_COUNT
  )
    return null;
  const item = parseFolderItem(value['item']);
  const folder = parseFolderNode(value['folder']);
  if (
    Boolean(item) === Boolean(folder) ||
    (item && folderTree(item.kind) !== branch) ||
    (folder && folder.tree !== branch)
  )
    return null;
  const choices: FolderConflict['choices'] = [];
  const seen = new Set<string>();
  for (const choice of raw) {
    if (!isRecord(choice)) return null;
    const { version, folderId, name, deleted } = choice;
    if (
      !isFolderId(version) ||
      seen.has(version) ||
      !parent(folderId) ||
      (name !== undefined && !validName(name)) ||
      (deleted !== undefined && deleted !== true)
    )
      return null;
    seen.add(version);
    choices.push({
      version,
      folderId,
      ...(name === undefined ? {} : { name }),
      ...(deleted ? { deleted } : {}),
    });
  }
  return { key, tree: branch, choices, ...(item ? { item } : {}), ...(folder ? { folder } : {}) };
}

export function parseFolderSnapshot(value: unknown): FolderSnapshot | null {
  if (!isRecord(value)) return null;
  const { revision, pending, incomplete } = value;
  const folders = value['folders'];
  const placements = value['placements'];
  const conflicts = value['conflicts'];
  if (
    !isFolderId(revision) ||
    typeof incomplete !== 'boolean' ||
    typeof pending !== 'number' ||
    !Number.isSafeInteger(pending) ||
    pending < 0 ||
    !Array.isArray(folders) ||
    folders.length > MAX_FOLDER_COUNT ||
    !Array.isArray(placements) ||
    placements.length > MAX_PLACEMENTS ||
    !Array.isArray(conflicts) ||
    conflicts.length > MAX_FOLDER_COUNT + MAX_PLACEMENTS
  )
    return null;
  const snapshot: FolderSnapshot = {
    revision,
    pending,
    incomplete,
    folders: [],
    placements: [],
    conflicts: [],
  };
  for (const raw of folders) {
    const folder = parseFolderNode(raw);
    if (!folder) return null;
    snapshot.folders.push(folder);
  }
  for (const raw of placements) {
    const placement = parseFolderPlacement(raw);
    if (!placement) return null;
    snapshot.placements.push(placement);
  }
  const keys = new Set<string>();
  for (const raw of conflicts) {
    const conflict = parseFolderConflict(raw);
    if (!conflict || keys.has(conflict.key)) return null;
    keys.add(conflict.key);
    snapshot.conflicts.push(conflict);
  }
  try {
    indexFolders(snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

/** All paths are bounded, including paths in imported snapshots and prospective transactions. */
export function indexFolders(snapshot: FolderSnapshot): FolderIndex {
  if (snapshot.folders.length > MAX_FOLDER_COUNT || snapshot.placements.length > MAX_PLACEMENTS)
    throw new FolderError('limit');
  const byId = new Map<string, FolderNode>();
  const children = new Map<string, FolderNode[]>();
  const names = new Set<string>();
  const locations = new Map<string, string | null>();
  for (const node of snapshot.folders) {
    const nameKey = folderNameKey(node.tree, node.parentId, node.name);
    if (names.has(nameKey) || byId.has(node.id)) throw new FolderError('duplicate');
    names.add(nameKey);
    byId.set(node.id, node);
    const key = JSON.stringify([node.tree, node.parentId]);
    const siblings = children.get(key) ?? [];
    siblings.push(node);
    children.set(key, siblings);
  }
  const path = (id: string | null): FolderNode[] => {
    const ancestors: FolderNode[] = [];
    const seen = new Set<string>();
    let cursor = id;
    while (cursor !== null) {
      if (seen.has(cursor)) throw new FolderError('cycle');
      if (seen.size >= MAX_FOLDER_DEPTH) throw new FolderError('limit');
      seen.add(cursor);
      const node = byId.get(cursor);
      if (!node) return [];
      ancestors.push(node);
      cursor = node.parentId;
    }
    return ancestors.reverse();
  };
  for (const node of snapshot.folders) {
    if (node.parentId !== null && byId.get(node.parentId)?.tree !== node.tree)
      throw new FolderError('invalid');
    path(node.id);
  }
  for (const { item, folderId } of snapshot.placements) {
    const key = folderItemKey(item);
    if (locations.has(key)) throw new FolderError('duplicate');
    if (folderId !== null && byId.get(folderId)?.tree !== folderTree(item.kind))
      throw new FolderError('invalid');
    locations.set(key, folderId);
  }
  return {
    byId,
    children: (branch, id) => children.get(JSON.stringify([branch, id])) ?? [],
    path,
    location: (item) => locations.get(folderItemKey(item)) ?? null,
    contains: (ancestor, id) => ancestor === null || path(id).some((node) => node.id === ancestor),
  };
}
