import { expect, it } from 'vitest';
import { emptyFolderSnapshot } from '../../../features/media-hub/folders/model';
import { createMediaItem, createVideoProjectItem } from '../test-support/items';
import { galleryZipPaths, type GalleryZipOptions } from './paths';

function selection(): GalleryZipOptions {
  return {
    items: ['one', 'two', 'outside'].map((id) => createMediaItem({ id })),
    preserve: true,
    relativeTo: 'parent',
    snapshot: {
      ...emptyFolderSnapshot(),
      folders: [
        { tree: 'files', id: 'parent', parentId: null, revision: '1', name: 'Library' },
        { tree: 'files', id: 'a', parentId: 'parent', revision: '2', name: 'AUX' },
        { tree: 'files', id: 'b', parentId: 'parent', revision: '3', name: '_AUX' },
      ],
      placements: [
        { item: { kind: 'media', id: 'one' }, folderId: 'a', revision: '1' },
        { item: { kind: 'media', id: 'two' }, folderId: 'b', revision: '2' },
      ],
    },
  };
}

it('reserves relative paths with unique names after Unicode, case and device normalization', () => {
  const options = selection();
  const path = galleryZipPaths(options);
  expect(path(options.items[0]!, 'e\u0301.png')).toBe('_AUX/é.png');
  expect(path(options.items[0]!, 'É.PNG')).toBe('_AUX/É (2).PNG');
  expect(path(options.items[1]!, 'CON')).toBe('_AUX (2)/_CON');
  expect(() => path(options.items[2]!, 'outside.txt')).toThrow('stale');
  expect(() => path(createVideoProjectItem(), 'project.mp4')).toThrow('invalid');
});

it('keeps flat ZIP as the default and contains traversal and absolute filenames in one segment', () => {
  const options = selection();
  const path = galleryZipPaths({ ...options, relativeTo: null });
  const item = options.items[0]!;
  expect(path(item, '../out')).toBe('Library/_AUX/..-out');
  expect(path(item, '/var/tmp')).toBe('Library/_AUX/-var-tmp');
  expect(path(item, 'C:\\private')).toBe('Library/_AUX/C--private');
  expect(galleryZipPaths()(item, 'image.png')).toBe('image.png');
  expect(() => galleryZipPaths({ ...options, preserve: false })).toThrow('stale');
});
