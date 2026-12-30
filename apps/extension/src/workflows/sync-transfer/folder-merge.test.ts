import { expect, it } from 'vitest';
import { emptyFolderSnapshot, indexFolders } from '../../features/media-hub/folders/model';
import { mergeFolderHeads } from './folder-merge';
import {
  folderHeads,
  encodeFolderChanges,
  parseFolderBatch,
  type FolderVersion,
} from './folder-batches';
import { syncCatalogRootKey, type CatalogOperation } from './catalog-graph';
import type { ScannedCatalog } from './catalog-history';

const item = { kind: 'media' as const, id: 'image' };
const key = syncCatalogRootKey('media', item.id);

function material(
  operationId: string,
  kind: 'edit' | 'delete' | 'restore' = 'edit',
  parents: string[] = []
): CatalogOperation {
  return {
    operationText: operationId,
    attempts: [],
    operation: {
      format: 'sniptale-sync-operation',
      version: 1,
      spaceId: 'space',
      rootId: item.id,
      rootKind: 'media',
      kind,
      parents,
      operationId,
      dependencies: [],
      envelope: null,
      objects: [],
    },
  };
}

function catalog(): ScannedCatalog {
  return {
    roots: new Map([
      [
        key,
        {
          rootKind: 'media',
          rootId: item.id,
          heads: ['v1'],
          conflict: false,
          deleted: false,
          blocked: false,
          unavailableDependencies: [],
        },
      ],
    ]),
    operations: new Map([['v1', material('v1')]]),
    pages: 1,
    metadataBytes: 0,
    invalid: [],
    invalidOperations: [],
    quarantined: [],
    pending: [],
  };
}

function node(id: string, parentId: string | null = null, name = id): FolderVersion {
  return {
    edit: {
      type: 'folder',
      id,
      value: { id, parentId, tree: 'files', name, revision: 'rev-' + name },
    },
    parents: [],
    material: null,
  };
}

function place(folderId: string): FolderVersion {
  return {
    edit: { type: 'placement', item, value: { item, folderId, revision: 'r' + folderId } },
    parents: [],
    material: { operationId: 'v1', artifact: null },
  };
}

function batch(...changes: FolderVersion[]) {
  return parseFolderBatch('space', encodeFolderChanges('space', changes)[0]!);
}

it('merges independent changes and keeps concurrent locations', () => {
  const original = batch(node('a'), node('b'));
  const rename = batch({ ...node('a', null, 'Updated'), parents: [original.digest] });
  const move = batch(place('a'));
  const conflict = batch(place('b'));
  const merge = (rows: (typeof original)[]) =>
    mergeFolderHeads(catalog(), folderHeads(rows), emptyFolderSnapshot(), new Set()).snapshot;
  const independent = merge([move, original, rename]);
  expect(indexFolders(independent).location(item)).toBe('a');
  expect(indexFolders(independent).path('a')[0]?.name).toBe('Updated');
  const both = merge([original, rename, move, conflict]);
  expect(both.conflicts[0]?.choices.map((choice) => choice.folderId).sort()).toEqual(['a', 'b']);
  expect(indexFolders(both).location(item)).toBeNull();
  const resolution = batch({ ...place('b'), parents: [move.digest, conflict.digest] });
  const resolved = merge([resolution, conflict, move, rename, original]);
  expect(resolved.conflicts).toEqual([]);
  expect(indexFolders(resolved).location(item)).toBe('b');
});

it('quarantines collisions cycles and missing parents', () => {
  const versions = batch(
    node('a', 'b'),
    node('b', 'a'),
    node('c', 'missing'),
    node('d', null, 'C')
  );
  const result = mergeFolderHeads(
    catalog(),
    folderHeads([versions]),
    emptyFolderSnapshot(),
    new Set()
  );
  expect(result.snapshot.conflicts).toHaveLength(4);
  expect(indexFolders(result.snapshot).children('files', null)).toHaveLength(4);
});

it('defers absent material and refuses a placement across a deletion boundary', () => {
  const versions = folderHeads([batch(node('a'), place('a'))]);
  const source = catalog();
  source.operations.delete('v1');
  expect(mergeFolderHeads(source, versions, emptyFolderSnapshot(), new Set()).deferred).toBe(true);
  source.operations.set('v1', material('v1'));
  source.operations.set('gone', material('gone', 'delete', ['v1']));
  source.operations.set('new', material('new', 'restore', ['gone']));
  source.roots.get(key)!.heads = ['new'];
  expect(
    mergeFolderHeads(source, versions, emptyFolderSnapshot(), new Set()).snapshot.placements
  ).toEqual([]);
});
