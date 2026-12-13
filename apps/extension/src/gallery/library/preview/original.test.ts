import { it, expect } from 'vitest';
import { createMediaItem } from '../actions/test-support';
import { originalTarget } from './original';
it('opens a fresh identity only for available video', () => {
  const item = createMediaItem({ id: 'video', mimeType: 'video/webm' });
  const first = originalTarget(item);
  expect(first.sourceMediaId).toBe(item.entityId ?? item.id);
  expect(originalTarget(item).aggregateId).not.toBe(first.aggregateId);
  for (const invalid of [
    undefined,
    { ...item, mimeType: 'image/png' },
    {
      ...item,
      lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1, trashedAt: 5 },
    },
  ]) {
    expect(() => originalTarget(invalid)).toThrow('project-unavailable');
  }
});
