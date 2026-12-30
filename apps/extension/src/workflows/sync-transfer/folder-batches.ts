import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  FolderError,
  folderItemKey,
  isFolderId,
  parseFolderNode,
  parseFolderItem,
  parseFolderPlacement,
} from '../../features/media-hub/folders/model';
import { editKey, type FolderEdit } from '../../composition/persistence/library-folders/lifecycle';
import { MAX_CATALOG_MANIFEST_BYTES } from '../../composition/persistence/sync-catalog/limits';
import { hashSyncText } from './wire-record';

export type FolderVersion = {
  edit: FolderEdit;
  parents: string[];
  material: { operationId: string; artifact: string | null } | null;
};

interface FolderBatch {
  digest: string;
  body: string;
  changes: FolderVersion[];
}

const bytes = new TextEncoder();
const hash = /^[a-f0-9]{64}$/u;
const MAX_CHANGES = 1024;

function refuse(): never {
  throw new FolderError('unavailable');
}

export function checkedEdit(raw: unknown): FolderEdit {
  if (!isRecord(raw)) return refuse();
  if (raw['type'] === 'folder' && isFolderId(raw['id'])) {
    const id = raw['id'];
    const value = parseFolderNode(raw['value']);
    if (raw['value'] !== null && value?.id !== id) return refuse();
    return { type: 'folder', id, value };
  }
  if (raw['type'] !== 'placement') return refuse();
  const item = parseFolderItem(raw['item']);
  const value = parseFolderPlacement(raw['value']);
  if (
    !item ||
    (raw['value'] !== null && (!value || folderItemKey(item) !== folderItemKey(value.item)))
  )
    return refuse();
  return { type: 'placement', item, value };
}

function checkedVersion(raw: unknown): FolderVersion {
  if (!isRecord(raw) || !Array.isArray(raw['parents']) || raw['parents'].length > MAX_CHANGES)
    return refuse();
  const parents = raw['parents'].map((parent: unknown) => {
    if (typeof parent !== 'string' || !hash.test(parent)) return refuse();
    return parent;
  });
  if (new Set(parents).size !== parents.length) return refuse();
  const edit = checkedEdit(raw['edit']);
  const proof = raw['material'];
  if (edit.type === 'folder' || edit.value === null) {
    if (proof !== null) return refuse();
    return { edit, parents, material: null };
  }
  if (!isRecord(proof) || !isFolderId(proof['operationId'])) return refuse();
  const artifact = proof['artifact'];
  if (artifact !== null && (typeof artifact !== 'string' || !hash.test(artifact))) return refuse();
  if ((edit.item.kind === 'scenario-export') !== (artifact !== null)) return refuse();
  return { edit, parents, material: { operationId: proof['operationId'], artifact } };
}

/** Batch names bind the exact normalized body, including deletion markers and all predecessor IDs. */
export function parseFolderBatch(spaceId: string, body: string, expected?: string): FolderBatch {
  if (bytes.encode(body).length > MAX_CATALOG_MANIFEST_BYTES) throw new FolderError('limit');
  const digest = hashSyncText(body);
  if (expected !== undefined && expected !== digest) return refuse();
  const raw: unknown = JSON.parse(body);
  if (
    !isRecord(raw) ||
    raw['format'] !== 'sniptale-folders' ||
    raw['version'] !== 1 ||
    raw['spaceId'] !== spaceId ||
    !isFolderId(raw['operationId']) ||
    !Array.isArray(raw['changes']) ||
    raw['changes'].length < 1 ||
    raw['changes'].length > MAX_CHANGES
  )
    return refuse();
  const changes = raw['changes'].map(checkedVersion);
  if (new Set(changes.map((item) => editKey(item.edit))).size !== changes.length) return refuse();
  const normalized = {
    format: 'sniptale-folders',
    version: 1,
    spaceId,
    operationId: raw['operationId'],
    changes,
  };
  if (JSON.stringify(normalized) !== body) return refuse();
  return { digest, body, changes };
}

export function encodeFolderChanges(spaceId: string, input: FolderVersion[]): string[] {
  const bodies: string[] = [];
  let changes: FolderVersion[] = [];
  let size = 0;
  const flush = () => {
    if (!changes.length) return;
    const body = JSON.stringify({
      format: 'sniptale-folders',
      version: 1,
      spaceId,
      operationId: crypto.randomUUID(),
      changes,
    });
    bodies.push(parseFolderBatch(spaceId, body).body);
    changes = [];
    size = 0;
  };
  for (const change of input) {
    const version = checkedVersion(change);
    const length = bytes.encode(JSON.stringify(version)).length + 1;
    if (changes.length === MAX_CHANGES || size + length > MAX_CATALOG_MANIFEST_BYTES - 2048)
      flush();
    size += length;
    changes.push(version);
  }
  flush();
  return bodies;
}

export type FolderHeads = Map<string, Map<string, FolderVersion>>;

export function folderHeads(batches: readonly FolderBatch[]): FolderHeads {
  const records = new Map<string, Map<string, FolderVersion>>();
  for (const batch of batches) {
    for (const change of batch.changes) {
      const key = editKey(change.edit);
      const versions = records.get(key) ?? new Map<string, FolderVersion>();
      versions.set(batch.digest, change);
      records.set(key, versions);
    }
  }
  for (const versions of records.values()) {
    const parents = new Set<string>();
    let tree: string | undefined;
    for (const [digest, version] of versions) {
      if (version.edit.type === 'folder' && version.edit.value) {
        if (tree && tree !== version.edit.value.tree) return refuse();
        tree = version.edit.value.tree;
      }
      for (const parent of version.parents) {
        if (parent === digest || !versions.has(parent)) return refuse();
        parents.add(parent);
      }
    }
    for (const parent of parents) versions.delete(parent);
    if (!versions.size || versions.size > MAX_CHANGES) return refuse();
  }
  return records;
}
