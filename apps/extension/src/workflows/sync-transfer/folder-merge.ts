import {
  FolderError,
  folderItemKey,
  folderNameKey,
  folderTree,
  MAX_FOLDER_DEPTH,
  MAX_FOLDER_NAME_LENGTH,
  type FolderConflict,
  type FolderItem,
  type FolderNode,
  type FolderPlacement,
  type FolderSnapshot,
} from '../../features/media-hub/folders/model';
import { editKey } from '../../composition/persistence/library-folders/lifecycle';
import { syncCatalogRootKey, type CatalogOperation } from './catalog-graph';
import type { ScannedCatalog } from './catalog-history';
import type { FolderHeads, FolderVersion } from './folder-batches';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { hashSyncText } from './wire-record';

type Material = NonNullable<FolderVersion['material']>;
type Alternatives = Map<string, FolderVersion>;

function materialOwner(item: FolderItem) {
  return {
    kind: item.kind === 'scenario-export' ? ('scenario-project' as const) : item.kind,
    id: item.projectId ?? item.id,
  };
}

// Immutable operations can have many exports. Build their lookup table once per catalog.
const artifacts = new WeakMap<CatalogOperation, Map<string, string>>();

function artifact(catalog: ScannedCatalog, head: string, item: FolderItem): string | null {
  const entry = catalog.operations.get(head);
  if (!entry || entry.operation.rootId !== item.projectId) return null;
  const cached = artifacts.get(entry);
  if (cached) return cached.get(item.id) ?? null;
  const metadata = entry.operation.envelope?.metadata;
  if (!isRecord(metadata) || !Array.isArray(metadata['exports'])) return null;
  const hashes = new Map(entry.operation.objects.map((object) => [object.objectId, object.sha256]));
  const versions = new Map<string, string>();
  for (const row of metadata['exports']) {
    if (
      !isRecord(row) ||
      typeof row['id'] !== 'string' ||
      row['projectId'] !== item.projectId ||
      versions.has(row['id'])
    )
      throw new FolderError('unavailable');
    const html = row['html'];
    const body =
      isRecord(html) && typeof html['objectId'] === 'string' ? hashes.get(html['objectId']) : null;
    if (html !== undefined && !body) throw new FolderError('unavailable');
    versions.set(
      row['id'],
      hashSyncText(
        JSON.stringify([row['id'], item.projectId, row['createdAt'], row['format'], body])
      )
    );
  }
  artifacts.set(entry, versions);
  return versions.get(item.id) ?? null;
}

/** A local unpublished basis may never bind a new placement to a previous lifetime. */
export function folderMaterial(
  catalog: ScannedCatalog,
  item: FolderItem,
  basis?: string[],
  anchor?: Material
): Material | null {
  const { kind, id } = materialOwner(item);
  const root = catalog.roots.get(syncCatalogRootKey(kind, id));
  if (anchor) {
    // A remote-only move was admitted against this exact lifetime, even before download.
    return lineage(catalog, item, anchor) === 'pending' ? null : anchor;
  }
  const operationId = root?.heads[0];
  if (
    !root ||
    root.deleted ||
    root.blocked ||
    root.conflict ||
    root.heads.length !== 1 ||
    !operationId ||
    (basis && (basis.length !== 1 || basis[0] !== operationId))
  )
    return null;
  const digest = item.kind === 'scenario-export' ? artifact(catalog, operationId, item) : null;
  if (item.kind === 'scenario-export' && !digest) return null;
  return { operationId, artifact: digest };
}

/** A delete followed by a restore starts another lifetime. Never traverse that boundary. */
function lineage(catalog: ScannedCatalog, item: FolderItem, material: Material) {
  const { kind, id } = materialOwner(item);
  const root = catalog.roots.get(syncCatalogRootKey(kind, id));
  const anchor = catalog.operations.get(material.operationId)?.operation;
  if (!root || !anchor || root.conflict || root.blocked) return 'pending';
  if (anchor.rootKind !== kind || anchor.rootId !== id || anchor.kind === 'delete')
    throw new FolderError('unavailable');
  if (root.deleted) return 'expired';
  const head = root.heads[0];
  if (!head || root.heads.length !== 1) return 'pending';
  if (item.kind === 'scenario-export' && artifact(catalog, head, item) !== material.artifact)
    return 'expired';
  const stack = [head];
  const visited = new Set<string>();
  while (stack.length) {
    const next = stack.pop()!;
    if (visited.has(next)) continue;
    visited.add(next);
    if (next === material.operationId) return 'active';
    const operation = catalog.operations.get(next)?.operation;
    if (!operation || operation.kind === 'delete' || operation.kind === 'restore') continue;
    stack.push(...operation.parents);
  }
  return 'expired';
}

function choice(version: string, { edit }: FolderVersion): FolderConflict['choices'][number] {
  if (!edit.value) return { version, folderId: null, deleted: true };
  if (edit.type === 'folder')
    return { version, folderId: edit.value.parentId, name: edit.value.name };
  return { version, folderId: edit.value.folderId };
}

function distinct(versions: Alternatives) {
  const meanings = new Set<string>();
  for (const [digest, version] of versions) {
    const { folderId, name, deleted } = choice(digest, version);
    meanings.add(JSON.stringify([folderId, name, deleted]));
  }
  return meanings.size > 1;
}

function conflict(key: string, versions: Alternatives): FolderConflict {
  const choices = [...versions]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, row]) => choice(id, row));
  for (const row of versions.values()) {
    const edit = row.edit;
    if (edit.type === 'placement')
      return { key, choices, tree: folderTree(edit.item.kind), item: edit.item };
    if (edit.value) return { key, choices, tree: edit.value.tree, folder: edit.value };
  }
  throw new FolderError('unavailable');
}

function repairFolders(nodes: Map<string, FolderNode>, report: (key: string) => void) {
  const broken = new Set<string>();
  for (const node of nodes.values()) {
    const ancestors = new Set<string>([node.id]);
    let cursor = node.parentId;
    while (cursor !== null) {
      const parent = nodes.get(cursor);
      if (
        !parent ||
        parent.tree !== node.tree ||
        ancestors.has(cursor) ||
        ancestors.size >= MAX_FOLDER_DEPTH
      ) {
        broken.add(node.id);
        break;
      }
      ancestors.add(cursor);
      cursor = parent.parentId;
    }
  }
  const names = new Map<string, string>();
  const nextSuffix = new Map<string, number>();
  for (const id of [...nodes.keys()].sort()) {
    const node = nodes.get(id)!;
    const parentId = broken.has(id) ? null : node.parentId;
    const key = folderNameKey(node.tree, parentId, node.name);
    const previous = names.get(key);
    let name = node.name;
    if (previous !== undefined) {
      report('folder:' + previous);
      let index = nextSuffix.get(key) ?? 2;
      do {
        const suffix = ' (' + index++ + ')';
        name =
          Array.from(node.name)
            .slice(0, MAX_FOLDER_NAME_LENGTH - suffix.length)
            .join('') + suffix;
      } while (names.has(folderNameKey(node.tree, parentId, name)));
      nextSuffix.set(key, index);
    }
    names.set(folderNameKey(node.tree, parentId, name), id);
    if (name !== node.name || parentId !== node.parentId) {
      report('folder:' + id);
      nodes.set(id, { ...node, name, parentId });
    }
  }
}

export function mergeFolderHeads(
  catalog: ScannedCatalog,
  heads: FolderHeads,
  current: FolderSnapshot,
  pending: Set<string>
) {
  const folders = new Map(current.folders.map((node) => [node.id, node]));
  const placements = new Map(current.placements.map((row) => [folderItemKey(row.item), row]));
  const conflicts = new Map<string, FolderConflict>();
  const last = new Map(current.conflicts.map((row) => [row.key, row]));
  const live = new Map<string, Alternatives>();
  const anchors = new Map<string, Material>();
  let deferred = false;
  const report = (key: string) => {
    const versions = live.get(key);
    if (!versions || !versions.size) {
      // A pending local placement still needs its destination. Retry after its root is enrolled.
      throw new FolderError('stale');
    }
    conflicts.set(key, conflict(key, versions));
  };
  for (const [key, versions] of heads) {
    if (pending.has(key)) continue;
    const active: Alternatives = new Map();
    let waiting = false;
    for (const [digest, version] of [...versions].sort(([a], [b]) => a.localeCompare(b))) {
      const edit = version.edit;
      if (edit.type === 'placement' && version.material) {
        const result = lineage(catalog, edit.item, version.material);
        if (result === 'expired') continue;
        if (result === 'pending') waiting = true;
      }
      active.set(digest, version);
    }
    if (waiting) {
      deferred = true;
      const existing = last.get(key);
      if (existing) conflicts.set(key, existing);
      continue;
    }
    live.set(key, active);
    const first = versions.values().next().value!.edit;
    if (first.type === 'folder') folders.delete(first.id);
    else placements.delete(folderItemKey(first.item));
    const divergent = distinct(active);
    if (divergent) report(key);
    // Keep an ambiguous folder and its subtree accessible at the root until explicit resolution.
    const candidate = [...active.values()].find((row) => row.edit.value);
    const selected = candidate?.edit;
    if (!selected || !selected.value) continue;
    if (selected.type === 'folder') {
      const value = selected.value;
      folders.set(selected.id, divergent ? { ...value, parentId: null } : value);
    } else {
      const value = selected.value;
      if (candidate?.material) anchors.set(folderItemKey(value.item), candidate.material);
      placements.set(folderItemKey(value.item), divergent ? { ...value, folderId: null } : value);
    }
  }
  repairFolders(folders, report);
  const visible: FolderPlacement[] = [];
  for (const value of placements.values()) {
    if (
      value.folderId !== null &&
      folders.get(value.folderId)?.tree !== folderTree(value.item.kind)
    ) {
      report(editKey({ type: 'placement', item: value.item, value }));
      visible.push({ ...value, folderId: null });
    } else visible.push(value);
  }
  return {
    snapshot: {
      ...current,
      folders: [...folders.values()],
      placements: visible,
      conflicts: [...conflicts.values()],
    },
    deferred,
    anchors,
  };
}
