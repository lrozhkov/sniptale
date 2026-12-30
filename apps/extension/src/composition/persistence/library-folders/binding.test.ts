import { expect, it } from 'vitest';
import { applyFolderCommand, readLibraryFolders } from './commands';
import { folder, scope, target, setupFolderDatabase } from './folder-database.test-support';
import { folderItemKey } from '../../../features/media-hub/folders/model';

const fixture = setupFolderDatabase();

it('checks the exact parent digest for a remote-only export without storing a native copy', async () => {
  await fixture.attach();
  const remote = {
    rootKind: 'scenario-project' as const,
    rootId: 's',
    operationId: 'v',
    sourceDigest: 'a'.repeat(64),
  };
  const entry = { kind: 'scenario-export' as const, id: 'e', projectId: 's', remote };
  const selected = await folder('html');
  const evidence = {
    scope,
    digest: target.digest,
    conflicts: new Set<string>(),
    selections: new Map([[folderItemKey(entry), remote]]),
    materials: new Map([[folderItemKey(entry), { operationId: 'v', artifact: 'd'.repeat(64) }]]),
  };
  const request = {
    type: 'place' as const,
    commandId: 'request',
    expectedRevision: selected.revision,
    items: [entry],
    folderId: 'html',
  };
  await expect(applyFolderCommand(request)).rejects.toMatchObject({ code: 'stale' });
  await expect(
    applyFolderCommand(request, { ...evidence, digest: 'c'.repeat(64) })
  ).rejects.toMatchObject({ code: 'stale' });
  expect((await readLibraryFolders()).placements).toEqual([]);
  const moved = await applyFolderCommand(request, evidence);
  expect(moved.placements[0]?.item).toEqual({ kind: 'scenario-export', id: 'e', projectId: 's' });
  expect(await fixture.db.count('scenario_exports')).toBe(0);
  await fixture.db.delete('scenario_projects', 's');
  expect((await readLibraryFolders()).placements).toEqual(moved.placements);
  expect(
    await fixture.db.get('library_folder_state', 'dirty:item:' + folderItemKey(entry))
  ).toMatchObject({
    anchor: { operationId: 'v', artifact: 'd'.repeat(64) },
  });
});

it.each([
  { savedIndependently: false },
  { lifecycle: { storageClass: 'temporary' } },
  { lifecycle: { storageClass: 'library', trashedAt: 0 } },
])('refuses dependent, temporary and trashed rows %o', async (props) => {
  await fixture.db.put('media_library', { id: 'id', ...props });
  const selected = await folder('images');
  await expect(
    applyFolderCommand({
      type: 'place',
      items: [{ kind: 'media', id: 'id' }],
      folderId: 'images',
      expectedRevision: selected.revision,
      commandId: 'request',
    })
  ).rejects.toMatchObject({ code: 'stale' });
});

it('refuses the legacy image workspace within an original media root', async () => {
  await fixture.db.put('image_workspaces', { aggregateId: 'original' });
  const selected = await folder('pictures', null, 'projects');
  await expect(
    applyFolderCommand({
      type: 'place',
      folderId: 'pictures',
      items: [{ kind: 'image-project', id: 'original' }],
      expectedRevision: selected.revision,
      commandId: 'implicit',
    })
  ).rejects.toMatchObject({ code: 'stale' });
});

it('moves active HTML independently of its trashed project and refuses a trashed export', async () => {
  const item = { kind: 'scenario-export' as const, id: 'html', projectId: 'guide' };
  const entry = { id: item.id, projectId: item.projectId };
  const project = { id: item.projectId, lifecycle: { storageClass: 'library' } };
  const trash = { updatedAt: 2, trashedAt: 2 };
  await fixture.db.put('scenario_exports', entry);
  await fixture.db.put('scenario_projects', {
    ...project,
    lifecycle: { ...project.lifecycle, ...trash },
  });
  const selected = await folder('files');
  const moved = await applyFolderCommand({
    type: 'place',
    items: [item],
    folderId: 'files',
    expectedRevision: selected.revision,
    commandId: 'place-active',
  });
  expect(moved.placements).toMatchObject([{ item, folderId: 'files' }]);
  await fixture.db.put('scenario_projects', project);
  await fixture.db.put('scenario_exports', { ...entry, trashState: trash });
  await expect(
    applyFolderCommand({
      type: 'place',
      items: [item],
      folderId: null,
      expectedRevision: (await readLibraryFolders()).revision,
      commandId: 'place-trashed',
    })
  ).rejects.toMatchObject({ code: 'stale' });
  expect((await readLibraryFolders()).placements).toEqual(moved.placements);
});

it.each(['missing', 'temporary', 'step-template'] as const)(
  'refuses a saved export placement with a %s project',
  async (kind) => {
    const item = { kind: 'scenario-export' as const, id: 'html', projectId: 'guide' };
    await fixture.db.put('scenario_exports', { id: item.id, projectId: item.projectId });
    if (kind !== 'missing')
      await fixture.db.put('scenario_projects', {
        id: item.projectId,
        ...(kind === 'temporary'
          ? { lifecycle: { storageClass: 'temporary', trashedAt: 2 } }
          : { project: { purpose: 'step-template' } }),
      });
    const selected = await folder('files');
    await expect(
      applyFolderCommand({
        type: 'place',
        items: [item],
        folderId: 'files',
        expectedRevision: selected.revision,
        commandId: 'place',
      })
    ).rejects.toMatchObject({ code: 'stale' });
    expect((await readLibraryFolders()).placements).toEqual([]);
  }
);
