import { expect, it } from 'vitest';
import {
  encodeFolderChanges,
  folderHeads,
  parseFolderBatch,
  type FolderVersion,
} from './folder-batches';
import { hashSyncText } from './wire-record';

function directory(id: string): FolderVersion {
  return {
    edit: {
      type: 'folder',
      id,
      value: { tree: 'files', parentId: null, id, revision: 'r', name: id },
    },
    parents: [],
    material: null,
  };
}

it('bounds each immutable batch and checks all names, sizes, keys and predecessors', () => {
  const input = Array.from({ length: 1025 }, (_, i) => directory('Каталог ' + i));
  const parts = encodeFolderChanges('space', input);
  expect(parts).toHaveLength(2);
  const batches = parts.map((text) => parseFolderBatch('space', text, hashSyncText(text)));
  expect(folderHeads(batches).size).toBe(1025);
  const text = parts[0]!;
  expect(() => parseFolderBatch('other', text)).toThrow();
  expect(() => parseFolderBatch('space', text, 'f'.repeat(64))).toThrow();
  expect(() => parseFolderBatch('space', text.replace('"version":1', '"version":2'))).toThrow();
  expect(() => parseFolderBatch('space', text + ' ')).toThrow();
  expect(() => parseFolderBatch('space', ' '.repeat(4194305))).toThrow();
  expect(() => encodeFolderChanges('space', [directory('..')])).toThrow();
  expect(() => encodeFolderChanges('space', [directory('a'), directory('a')])).toThrow();
  const child = { ...directory('new'), parents: [batches[0]!.digest] };
  const broken = parseFolderBatch('space', encodeFolderChanges('space', [child])[0]!);
  expect(() => folderHeads([...batches, broken])).toThrow();
  const changedTree = directory('Каталог 0');
  if (changedTree.edit.type !== 'folder' || !changedTree.edit.value) throw Error('Missing fixture');
  changedTree.edit.value.tree = 'projects';
  const wrongTree = parseFolderBatch('space', encodeFolderChanges('space', [changedTree])[0]!);
  expect(() => folderHeads([...batches, wrongTree])).toThrow();
});

it('preserves a long sequence of moves beyond ten thousand immutable operations', () => {
  const item = { kind: 'media' as const, id: 'clip' };
  const history = [];
  let parents: string[] = [];
  for (let i = 0; i <= 10000; i++) {
    const row: FolderVersion = {
      edit: {
        type: 'placement',
        item,
        value: { item, folderId: 'folder-' + i, revision: 'r' + i },
      },
      parents,
      material: { operationId: 'material', artifact: null },
    };
    const batch = parseFolderBatch('space', encodeFolderChanges('space', [row])[0]!);
    parents = [batch.digest];
    history.push(batch);
  }
  expect(history.reduce((total, batch) => total + batch.body.length + 160, 0)).toBeLessThan(
    64 * 1024 * 1024
  );
  expect([...folderHeads(history.reverse()).values()][0]?.size).toBe(1);
});
