import { expect, it } from 'vitest';
import { createRemoteRootGalleryItem } from '../library/items/adapters';
import { getFilteredGalleryItems } from './selectors';

it('searches and filters checked remote presentation without native media rows', () => {
  const remote = createRemoteRootGalleryItem({
    source: 'remote',
    tags: ['remote-topic'],
    label: 'Remote project',
    kind: 'image',
    mimeType: 'image/png',
    size: 1024,
    createdAt: 10,
    updatedAt: 20,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'media',
      rootId: 'remote-root',
      operationId: 'operation-1',
      sourceDigest: 'a'.repeat(64),
    },
  });
  const inputs = {
    items: [remote],
    activeTags: [],
    folderFilter: 'screenshot' as const,
    search: 'remote',
    scope: 'library' as const,
    sortMode: 'newest' as const,
  };
  expect(getFilteredGalleryItems(inputs)).toEqual([remote]);
  expect(getFilteredGalleryItems({ ...inputs, activeTags: ['remote-topic'] })).toEqual([remote]);
  expect(getFilteredGalleryItems({ ...inputs, activeTags: ['missing-topic'] })).toEqual([]);
  expect(getFilteredGalleryItems({ ...inputs, folderFilter: 'audio' })).toEqual([]);
  expect(getFilteredGalleryItems({ ...inputs, scope: 'temporary' })).toEqual([]);
  const snapshot = createRemoteRootGalleryItem({
    ...remote.remote,
    kind: 'web-archive',
    mimeType: 'application/x-sniptale-web-snapshot',
  });
  expect(
    getFilteredGalleryItems({ ...inputs, items: [snapshot], folderFilter: 'web-snapshot' })
  ).toEqual([snapshot]);
  expect(
    getFilteredGalleryItems({ ...inputs, items: [snapshot], folderFilter: 'recording' })
  ).toEqual([]);
});

it('counts and filters remote exports independently of their project and image workspace', async () => {
  const { getGalleryCounts } = await import('./selectors');
  const parent = createRemoteRootGalleryItem({
    source: 'remote',
    label: 'Guide',
    tags: ['tag'],
    kind: 'scenario',
    mimeType: null,
    size: 1,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'scenario-project',
      rootId: 'guide',
      operationId: 'op',
      sourceDigest: 'a'.repeat(64),
    },
  });
  const child = createRemoteRootGalleryItem({
    ...parent.remote,
    label: 'guide.html',
    mimeType: 'text/html',
    scenarioExport: { id: 'saved', projectId: 'guide', format: 'html' },
  });
  const image = createRemoteRootGalleryItem({
    ...parent.remote,
    kind: 'image-project',
    selection: { ...parent.remote.selection, rootKind: 'image-project' },
  });
  const items = [parent, child, image];
  const args = {
    items,
    activeTags: ['tag'],
    scope: 'all' as const,
    search: 'guide',
    sortMode: 'newest' as const,
  };
  expect(getGalleryCounts(items)).toMatchObject({
    all: 3,
    scenario: 1,
    export: 1,
    'image-project': 1,
  });
  expect(getFilteredGalleryItems({ ...args, folderFilter: 'scenario' })).toEqual([parent]);
  expect(getFilteredGalleryItems({ ...args, folderFilter: 'export' })).toEqual([child]);
  expect(getFilteredGalleryItems({ ...args, folderFilter: 'image-project' })).toEqual([image]);
});
