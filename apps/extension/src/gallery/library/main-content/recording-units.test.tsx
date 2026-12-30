import { expect, it } from 'vitest';
import { mergeGalleryItems } from '../folders/items';
import { createRemoteRootGalleryItem } from '../items/adapters';
import { createMediaItem } from '../test-support/items';
import { buildGalleryListUnits } from './recording-units';

it('groups interleaved recording members at their first rendered occurrence and orders tracks', () => {
  const webcam = createMediaItem({
    id: 'webcam',
    recordingGroupView: {
      groupId: 'group',
      memberCount: 2,
      order: 1,
      role: 'webcam',
      sourceLabel: 'Webcam',
      projectId: null,
    },
  });
  const display = createMediaItem({
    id: 'display',
    recordingGroupView: {
      groupId: 'group',
      memberCount: 2,
      order: 0,
      role: 'display',
      sourceLabel: 'Display',
      projectId: null,
    },
  });
  const middle = createMediaItem({ id: 'middle' });
  const units = buildGalleryListUnits([webcam, middle, display]);
  expect(units).toEqual([
    {
      kind: 'recording-group',
      representativeId: 'webcam',
      groupId: 'group',
      memberCount: 2,
      items: [display, webcam],
    },
    { kind: 'item', item: middle },
  ]);
});

it('keeps the recording group intact when one track exists only on the server', () => {
  const local = createMediaItem({
    id: 'camera',
    kind: 'recording',
    recordingGroup: { groupId: 'capture', role: 'webcam', order: 1, sourceLabel: 'Camera' },
  });
  const remote = createRemoteRootGalleryItem({
    source: 'remote',
    kind: 'video',
    mediaKind: 'recording',
    label: 'Screen',
    tags: [],
    mimeType: 'video/webm',
    size: 3,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    recordingGroup: { groupId: 'capture', role: 'display', order: 0, sourceLabel: 'Screen' },
    selection: {
      rootKind: 'media',
      rootId: 'screen',
      operationId: 'op',
      sourceDigest: 'a'.repeat(64),
    },
  });
  const items = mergeGalleryItems([local], [remote]);
  expect(buildGalleryListUnits(items)).toEqual([
    {
      kind: 'recording-group',
      groupId: 'capture',
      representativeId: local.id,
      memberCount: 2,
      items: [items[1], items[0]],
    },
  ]);
});
