import { expect, it } from 'vitest';
import {
  MAX_FOLDER_DEPTH,
  emptyFolderSnapshot,
  folderItemKey,
  folderNameKey,
  indexFolders,
  normalizeFolderName,
  parseFolderCommand,
  parseFolderSnapshot,
  type FolderNode,
} from './model';

const root: FolderNode = {
  id: 'folder',
  tree: 'files',
  parentId: null,
  name: 'Файлы',
  revision: 'r',
};

it('indexes both trees and keeps independent identities distinct', () => {
  const item = { kind: 'media' as const, id: 'one' };
  const child = { ...root, id: 'child', parentId: 'folder' };
  const index = indexFolders({
    ...emptyFolderSnapshot(),
    folders: [root, child, { ...root, tree: 'projects', id: 'other' }],
    placements: [{ item, revision: 'r', folderId: child.id }],
  });
  expect(index.path('child')).toEqual([root, child]);
  expect(index.contains(root.id, 'child')).toBe(true);
  expect(index.children('projects', null).map((node) => node.id)).toEqual(['other']);
  expect(index.location(item)).toBe('child');
  expect(index.location({ kind: 'image-project', id: item.id })).toBeNull();
  expect(folderItemKey({ kind: 'scenario-export', id: 'a:b', projectId: 'c' })).not.toBe(
    folderItemKey({ kind: 'scenario-export', id: 'a', projectId: 'b:c' })
  );
});

it.each([
  '',
  ' ',
  '.',
  '..',
  'a/b',
  'a\\b',
  '．',
  'Ａ／Ｂ',
  'a\t',
  '\u0000',
  'a\u202eb',
  'a'.repeat(129),
])('refuses a reserved or ambiguous path segment %j', (name) => {
  expect(() => normalizeFolderName(name)).toThrow();
});

it('compares canonical sibling names while retaining their spelling', () => {
  expect(normalizeFolderName('  Пример 🖼  ')).toBe('Пример 🖼');
  expect(normalizeFolderName('📁'.repeat(128))).toHaveLength(256);
  expect(folderNameKey('files', null, 'E\u0301')).toBe(folderNameKey('files', null, 'é'));
  expect(folderNameKey('projects', null, 'é')).not.toBe(folderNameKey('files', null, 'é'));
});

it('rejects invalid IPC, cross-tree parents, cycles, duplicate placements and excessive depth', () => {
  const selected = { kind: 'scenario-export', id: 'child', projectId: 'scenario' };
  const command = {
    type: 'place',
    expectedRevision: 'r',
    commandId: 'c',
    folderId: null,
    items: [selected],
  };
  expect(parseFolderCommand(command)).toEqual(command);
  expect(parseFolderCommand({ ...command, items: [selected, selected] })).toBeNull();
  expect(
    parseFolderCommand({
      ...command,
      items: [
        {
          ...selected,
          remote: {
            rootKind: 'scenario-project',
            rootId: 'other',
            operationId: 'id',
            sourceDigest: 'id',
          },
        },
      ],
    })
  ).toBeNull();
  const row = { item: selected, revision: 'r', folderId: null };
  expect(parseFolderSnapshot({ ...emptyFolderSnapshot(), placements: [row, row] })).toBeNull();
  const folders = Array.from({ length: MAX_FOLDER_DEPTH + 1 }, (_, index) => ({
    ...root,
    id: String(index),
    parentId: index ? String(index - 1) : null,
  }));
  expect(parseFolderSnapshot({ ...emptyFolderSnapshot(), folders: folders.slice(1) })).toBeNull();
  expect(
    parseFolderSnapshot({ ...emptyFolderSnapshot(), folders: folders.slice(0, -1) })
  ).not.toBeNull();
  for (const invalid of [
    folders,
    [{ ...root, parentId: 'folder' }],
    [root, { ...root, id: 'b', tree: 'projects', parentId: 'folder' }],
  ])
    expect(parseFolderSnapshot({ ...emptyFolderSnapshot(), folders: invalid })).toBeNull();
});
