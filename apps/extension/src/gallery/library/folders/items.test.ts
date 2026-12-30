import { expect, it } from 'vitest';
import { emptyFolderSnapshot, indexFolders } from '../../../features/media-hub/folders/model';
import { createRemoteRootGalleryItem } from '../items/adapters';
import {
  createMediaItem,
  createScenarioExportItem,
  createScenarioItem,
  createImageProjectItem,
} from '../test-support/items';
import {
  canMoveGalleryCard,
  canSelectGalleryCard,
  galleryFolderItem,
  galleryFolderTarget,
  mergeGalleryItems,
  scopeGalleryItems,
} from './items';

function server() {
  return createRemoteRootGalleryItem({
    source: 'remote',
    label: 'Saved',
    tags: [],
    kind: 'scenario',
    mimeType: null,
    size: 3,
    createdAt: 1,
    updatedAt: 2,
    unavailable: false,
    conflict: false,
    deleted: false,
    selection: {
      rootKind: 'scenario-project',
      rootId: 'parent',
      operationId: 'op',
      sourceDigest: 'a'.repeat(64),
    },
  });
}

it('keeps the native project, the selected export and its receipt distinct', () => {
  const parent = server();
  const child = createRemoteRootGalleryItem({
    ...parent.remote,
    scenarioExport: { projectId: 'parent', id: 'child', format: 'html' },
  });
  const expected = { kind: 'scenario-export', projectId: 'parent', id: 'child' };
  expect(child.id).not.toBe(parent.id);
  expect(galleryFolderTarget(child)).toEqual({ ...expected, remote: parent.remote.selection });
  expect(galleryFolderItem(child)).toEqual(expected);
  const local = createScenarioExportItem({ entityId: 'child' });
  local.project.id = 'parent';
  const project = createScenarioItem({ entityId: 'parent' });
  const committed = [parent, child].map((item) =>
    createRemoteRootGalleryItem({ ...item.remote, materialized: true })
  );
  expect(mergeGalleryItems([project], committed)).toEqual([project, committed[1]]);
  expect(mergeGalleryItems([project, local], committed)).toEqual([project, local]);
  const conflict = mergeGalleryItems([local], [child]);
  expect(conflict).toHaveLength(2);
  expect(conflict.every((item) => item.folderVersionConflict && !canMoveGalleryCard(item))).toBe(
    true
  );
});

it('scopes both trees before search and includes only direct members without a query', () => {
  const outside = createMediaItem({ id: 'outside' });
  const direct = createMediaItem({ id: 'same' });
  const project = { ...createImageProjectItem(), entityId: 'same' };
  const nested = server();
  const child = createRemoteRootGalleryItem({
    ...nested.remote,
    scenarioExport: { projectId: 'parent', id: 'child', format: 'html' },
  });
  const index = indexFolders({
    ...emptyFolderSnapshot(),
    folders: [
      { id: 'a', name: 'A', parentId: null, tree: 'files', revision: '1' },
      { id: 'b', name: 'B', parentId: 'a', tree: 'files', revision: '2' },
    ],
    placements: [
      { item: galleryFolderItem(direct), folderId: 'a', revision: '3' },
      { item: galleryFolderItem(child), folderId: 'b', revision: '4' },
    ],
  });
  const all = [outside, direct, child, project, nested];
  const scope = { index, tree: 'files' as const, folderId: 'a', everywhere: false };
  expect(scopeGalleryItems(all, scope, false)).toEqual([direct]);
  expect(scopeGalleryItems(all, scope, true)).toEqual([direct, child]);
  expect(scopeGalleryItems(all, { ...scope, everywhere: true }, true)).toEqual(all);
  expect(scopeGalleryItems(all, { ...scope, folderId: null }, false)).toEqual([outside]);
  expect(scopeGalleryItems(all, { ...scope, folderId: null, tree: 'projects' }, false)).toEqual([
    project,
    nested,
  ]);
});

it('distinguishes selecting records from moving drafts, retained sources and conflicting versions', () => {
  const draft = createMediaItem({
    lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 },
  });
  expect(canSelectGalleryCard(draft)).toBe(true);
  expect(canMoveGalleryCard(draft)).toBe(false);
  expect(canMoveGalleryCard({ ...createMediaItem(), savedIndependently: false })).toBe(false);
  const remote = server();
  expect(canMoveGalleryCard(remote)).toBe(true);
  expect(
    canMoveGalleryCard({
      ...remote,
      lifecycle: {
        storageClass: 'library',
        savedAt: 1,
        trashedAt: 3,
        updatedAt: 3,
      },
    })
  ).toBe(false);
  expect(
    canMoveGalleryCard(createRemoteRootGalleryItem({ ...remote.remote, conflict: true }))
  ).toBe(false);
});
