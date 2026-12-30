import { expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import {
  folderItemKey,
  folderTree,
  indexFolders,
  type FolderItem,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import { createGuideProject } from '../../../features/scenario/project/factories';
import * as assets from '../assets';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { createScenarioProjectEntry } from '../scenario/projects/entry';
import { getScenarioStoredProject } from '../scenario/storage';
import { applyPreparedImageReplica } from '../sync-capture/apply-image';
import { applyPreparedScenarioReplica } from '../sync-capture/apply-scenario';
import { applyFolderCommand, readLibraryFolders } from './commands';
import { folder, setupFolderDatabase, target } from './folder-database.test-support';
import { ITEM_STORES } from './lifecycle';
import { FOLDER_STORES, writeFolderChanges } from './store';

vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  readAssetFile: vi.fn(),
  listReadyJournals: vi.fn(async () => []),
  completePhysicalDeleteOperation: vi.fn(async () => undefined),
}));

const fixture = setupFolderDatabase();
const targets: FolderItem[] = [
  { kind: 'media', id: 'm' },
  { kind: 'scenario-project', id: 's' },
  { kind: 'scenario-export', id: 'e', projectId: 's' },
  { kind: 'video-review', id: 'r' },
  { kind: 'video-project', id: 'v' },
  { kind: 'image-project', id: 'i' },
];

function source(item: FolderItem, trash = false) {
  const lifecycle = {
    storageClass: 'library',
    updatedAt: 1,
    savedAt: 1,
    ...(trash ? { trashedAt: 2 } : {}),
  };
  if (item.kind === 'image-project')
    return { aggregateId: item.id, lifecycle, sourceMediaId: 'image' };
  if (item.kind === 'video-review') return { aggregateId: item.id, project: { lifecycle } };
  if (item.kind === 'scenario-export')
    return { id: item.id, projectId: item.projectId, trashState: lifecycle };
  return { id: item.id, lifecycle };
}

it.each(targets)('keeps recreated identities in their own location ($kind)', async (item) => {
  const db = fixture.db;
  const store = ITEM_STORES[item.kind];
  if (item.kind === 'scenario-export') await db.put('scenario_projects', { id: item.projectId });
  await db.put(store, source(item));
  const created = await folder('folder', null, folderTree(item.kind));
  const moved = await applyFolderCommand({
    type: 'place',
    folderId: 'folder',
    items: [item],
    commandId: 'first',
    expectedRevision: created.revision,
  });
  const tx = db.transaction(store, 'readwrite');
  await tx.store.put(source(item, true));
  await tx.done;
  const trashed = await readLibraryFolders();
  expect(trashed.revision).not.toBe(moved.revision);
  await db.put(store, source(item));
  const active = await readLibraryFolders();
  expect(active.revision).not.toBe(trashed.revision);
  expect(indexFolders(active).location(item)).toBe('folder');
  const purge = db.transaction(store, 'readwrite');
  const deletion = purge.store.delete(item.id);
  const replacement = db.put(store, source(item));
  await Promise.all([deletion, purge.done, replacement]);
  expect(indexFolders(await readLibraryFolders()).location(item)).toBeNull();
  expect(await db.getKey(store, item.id)).toBe(item.id);
});

it('removes child placements together with a parent and rolls back an aborted purge', async () => {
  const db = fixture.db;
  const child = targets[2]!;
  await db.put('scenario_projects', { id: child.projectId });
  await db.put('scenario_exports', source(child));
  const { revision: expectedRevision } = await folder('exports');
  await applyFolderCommand({
    type: 'place',
    items: [child],
    folderId: 'exports',
    expectedRevision,
    commandId: 'place',
  });
  const tx = db.transaction('scenario_projects', 'readwrite');
  await tx.store.clear();
  tx.abort();
  await expect(tx.done).rejects.toBeDefined();
  expect(indexFolders(await readLibraryFolders()).location(child)).toBe('exports');
  await db.clear('scenario_projects');
  expect(indexFolders(await readLibraryFolders()).location(child)).toBeNull();
});

it('keeps a linked image placement moved during replica preparation', async () => {
  await fixture.attach();
  const file = new File(['image'], 'original.png', { type: 'image/png' });
  const read = vi.mocked(assets.readAssetFile).mockResolvedValue(file);
  const originalRef: assets.AssetRef = {
    assetId: 'original',
    location: { kind: 'opfs', objectKey: 'objects/original' },
    size: file.size,
    mimeType: file.type,
    createdAt: 1,
    sha256: null,
  };
  const original = {
    ...target.scope,
    authorization: target.authorization,
    operationId: 'original-image',
    sourceDigest: 'a'.repeat(64),
    expectedBasis: [],
    expectedLocalGeneration: 0,
    expectedNativeRevision: null,
    media: createMediaLibraryEntry({
      id: 'picture',
      source: { kind: 'stored-asset', assetId: originalRef.assetId },
      size: file.size,
      workspaceRevision: 1,
      imageContentState: 'original',
      lifecycle: createLibraryLifecycle('library', 1),
    }),
    originalRef,
    workspace: null,
    documentRefs: [],
    presentation: null,
  };
  await applyPreparedImageReplica(original);
  const item = { kind: 'image-project', id: 'linked-image' } as const;
  const linked = {
    ...original,
    operationId: 'first-image-project',
    sourceDigest: 'b'.repeat(64),
    linkedOriginal: { mediaId: original.media.id, generation: 1, basis: [original.operationId] },
    workspace: {
      aggregateId: item.id,
      sourceMediaId: original.media.id,
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
      sourceUrl: null,
      sourceTitle: null,
      lifecycle: createLibraryLifecycle('library', 1),
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'original'),
    },
    documentRefs: [originalRef],
  };
  await applyPreparedImageReplica(linked);
  const destination = await folder('pictures', null, 'projects');
  let moved: FolderSnapshot | undefined;
  read.mockImplementationOnce(async () => {
    moved = await applyFolderCommand({
      type: 'place',
      items: [item],
      folderId: 'pictures',
      commandId: 'move-image',
      expectedRevision: destination.revision,
    });
    return file;
  });
  const next = {
    ...linked,
    operationId: 'next-image-project',
    sourceDigest: 'c'.repeat(64),
    expectedBasis: [linked.operationId],
    expectedLocalGeneration: 1,
    expectedNativeRevision: 1,
    workspace: { ...linked.workspace, revision: 2, updatedAt: 2, sourceTitle: 'Updated' },
  };
  await expect(applyPreparedImageReplica(next)).resolves.toEqual({
    status: 'applied',
    generation: 2,
  });
  expect(await fixture.db.get('image_workspaces', item.id)).toMatchObject({
    revision: 2,
    sourceTitle: 'Updated',
  });
  expect(await readLibraryFolders()).toEqual(moved);
  const pending: unknown = await fixture.db.get(
    'library_folder_state',
    'dirty:item:' + folderItemKey(item)
  );
  expect(pending).toMatchObject({
    edit: { type: 'placement', item, value: { folderId: 'pictures', revision: 'move-image' } },
  });
});

it('keeps scenario placements and conflicts through a replica revision and retires only removed exports', async () => {
  await fixture.attach();
  const cleanup = vi.mocked(assets.completePhysicalDeleteOperation).mockClear();
  const project = createGuideProject('Guide', 'guide', 1);
  const entry = createScenarioProjectEntry({ project, existing: undefined, updatedAt: 1 });
  const parent = { kind: 'scenario-project' as const, id: project.id };
  const saved = { kind: 'scenario-export' as const, projectId: project.id, id: 'saved' };
  const ambiguous = { ...saved, id: 'ambiguous' };
  const removed = { ...saved, id: 'removed' };
  const outputs = [saved, ambiguous, removed].map(({ id, projectId }) => ({
    id,
    projectId,
    filename: id + '.html',
    format: 'html' as const,
    createdAt: 1,
    size: 12,
    html: { mode: 'guide' as const, assetId: id + '-body' },
  }));
  const exportRefs: assets.AssetRef[] = outputs.map(({ html, size }) => ({
    assetId: html.assetId,
    location: { kind: 'opfs', objectKey: 'objects/' + html.assetId },
    createdAt: 1,
    size,
    mimeType: 'text/html',
    sha256: null,
  }));
  const first = {
    ...target.scope,
    authorization: target.authorization,
    operationId: 'guide-first',
    sourceDigest: 'a'.repeat(64),
    expectedLocalGeneration: 0,
    expectedBasis: [],
    expectedWorkspaceRevision: null,
    dependencies: [],
    root: { entry, exports: outputs, exportRefs, assets: [], stepDocuments: [], thumbnails: [] },
  };
  await applyPreparedScenarioReplica(first);
  const initial = await readLibraryFolders();
  const tx = fixture.db.transaction([...FOLDER_STORES], 'readwrite');
  const before = await writeFolderChanges(
    tx,
    initial,
    {
      ...initial,
      folders: [
        { tree: 'projects', id: 'guides', parentId: null, name: 'Guides', revision: 'guides' },
        { tree: 'files', id: 'html', parentId: null, name: 'HTML', revision: 'html' },
      ],
      placements: [
        { item: parent, folderId: 'guides', revision: 'project' },
        { item: saved, folderId: 'html', revision: 'kept' },
        { item: ambiguous, folderId: null, revision: 'conflicted' },
        { item: removed, folderId: 'html', revision: 'old' },
      ],
      conflicts: [
        {
          key: 'item:' + folderItemKey(ambiguous),
          tree: 'files',
          item: ambiguous,
          choices: [
            { version: 'left', folderId: 'html' },
            { version: 'right', folderId: null },
          ],
        },
      ],
    },
    'incoming'
  );
  await tx.done;
  expect(before.pending).toBe(0);
  const renamed = {
    ...first,
    operationId: 'guide-renamed',
    sourceDigest: 'b'.repeat(64),
    expectedLocalGeneration: 1,
    expectedBasis: [first.operationId],
    expectedWorkspaceRevision: 2,
    root: { ...first.root, entry: { ...entry, project: { ...project, name: 'Updated guide' } } },
  };
  await applyPreparedScenarioReplica(renamed);
  expect(await getScenarioStoredProject(fixture.db, project.id)).toMatchObject({
    project: { name: 'Updated guide' },
    workspaceRevision: 3,
  });
  expect(await fixture.db.get('scenario_project_revisions', project.id)).toMatchObject({
    revision: 2,
  });
  expect(await readLibraryFolders()).toEqual(before);
  const reduced = {
    ...renamed,
    operationId: 'guide-reduced',
    sourceDigest: 'c'.repeat(64),
    expectedLocalGeneration: 2,
    expectedBasis: [renamed.operationId],
    expectedWorkspaceRevision: 3,
    root: { ...renamed.root, exports: outputs.slice(0, 2), exportRefs: exportRefs.slice(0, 2) },
  };
  await applyPreparedScenarioReplica(reduced);
  expect(await fixture.db.get('scenario_exports', removed.id)).toBeUndefined();
  expect(await fixture.db.get('scenario_exports', saved.id)).toEqual(outputs[0]);
  expect(cleanup).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ assetIds: ['removed-body'] }),
    undefined
  );
  const after = await readLibraryFolders();
  expect(after.placements).toEqual(before.placements.filter(({ item }) => item.id !== removed.id));
  expect(after.conflicts).toEqual(before.conflicts);
  expect(await fixture.db.getAllFromIndex('library_folder_state', 'kind', 'dirty')).toMatchObject([
    { edit: { type: 'placement', item: removed, value: null } },
  ]);
  await expect(applyPreparedScenarioReplica(reduced)).resolves.toEqual({
    status: 'duplicate',
    generation: 3,
  });
  expect(await readLibraryFolders()).toEqual(after);
});
