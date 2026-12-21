import { it, expect, vi } from 'vitest';
import { createMediaItem } from './test-support';
import { connectedLibraryChange } from './connected-library';
it('sends the observed revision and leaves local storage to the standalone owner', async () => {
  const item = { ...createMediaItem({ id: 'a' }), libraryRevision: 'rev' };
  const change = { action: 'trash' } as const;
  expect(connectedLibraryChange([item], change)).toBeUndefined();
  const libraryChange = vi.fn().mockResolvedValue(['a']);
  vi.stubGlobal('sniptaleConnectedGallery', { libraryChange });
  try {
    expect(await connectedLibraryChange([item], change)).toEqual(['a']);
    expect(libraryChange).toHaveBeenCalledWith({ targets: [{ id: 'a', revision: 'rev' }], change });
  } finally {
    vi.unstubAllGlobals();
  }
});
